// The one place that owns a Chrome process and talks CDP to it.
// There is no API key here: the upstream is the signed-in chat web app, so the
// browser profile *is* the credential. Losing the profile logs the donor out.
import { spawn } from "node:child_process";
import type { Config } from "./config.ts";

export type ChatStart =
  | { ok: true; status: number; next(): Promise<string | null>; close(): void }
  | { ok: false; status: number; type: string; message: string };

type Cdp = (method: string, params?: Record<string, unknown>) => Promise<any>;
type PageReply = { status: number; buf: string[]; done: boolean; error?: string };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function connect(port: number, timeoutMs = 40_000): Promise<WebSocket> {
  const deadline = Date.now() + timeoutMs;
  let lastErr = "";
  while (Date.now() < deadline) {
    try {
      const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
      const page = list.find((t) => t.type === "page");
      if (page) return new WebSocket(page.webSocketDebuggerUrl);
    } catch (err) {
      lastErr = (err as Error).message;
    }
    await sleep(500);
  }
  throw new Error(`cdp did not come up on :${port} (${lastErr || "no page target"})`);
}

export type Bridge = {
  /** Starts one upstream call inside the signed-in page and streams its lines. */
  chat(payload: unknown): Promise<ChatStart>;
  close(): Promise<void>;
};

export async function createBridge(config: Config): Promise<Bridge> {
  const port = config.chatCdpPort;
  const child = spawn(
    config.chatBrowserPath,
    [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${config.chatProfileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      config.chatOrigin,
    ],
    { stdio: "ignore", detached: true },
  );
  child.unref();

  const ws = await connect(port);
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("cdp socket failed"));
  });

  let seq = 0;
  const pending = new Map<number, (value: any) => void>();
  ws.onmessage = (event: MessageEvent) => {
    const msg = JSON.parse(String(event.data)) as { id?: number };
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)!(msg);
      pending.delete(msg.id);
    }
  };

  const cdp: Cdp = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++seq;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async <T>(expression: string): Promise<T | undefined> => {
    const reply = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (reply?.result?.exceptionDetails) {
      console.error(`chat bridge: evaluate failed: ${String(reply.result.exceptionDetails.text).slice(0, 200)}`);
      return undefined;
    }
    const value = reply?.result?.result?.value;
    return typeof value === "string" ? (JSON.parse(value) as T) : undefined;
  };

  await cdp("Runtime.enable", {});
  // Clerk mints the session JWT in-page; give the boot scripts a moment.
  await sleep(config.chatBootWaitMs);

  // One browser, one page: calls serialize so two callers never interleave, and the
  // page's patched fetch is what makes the request human-signed.
  // ponytail: a global lock. Per-donor browsers if concurrency ever matters.
  let queue: Promise<unknown> = Promise.resolve();
  let callId = 0;

  const fail = (detail: string): ChatStart => {
    console.error(`chat bridge: ${detail}`);
    return { ok: false, status: 502, type: "upstream_unavailable", message: "chat session unavailable" };
  };

  return {
    chat(payload: unknown): Promise<ChatStart> {
      const run = async (): Promise<ChatStart> => {
        const id = ++callId;
        const url = config.chatOrigin.replace(/\/+$/, "") + "/api/chat-completion";
        const body = JSON.stringify(payload);
        const start = `(() => {
          const box = (window.__relayCalls = window.__relayCalls || {});
          const id = ${id};
          box[id] = { status: 0, buf: [], done: false, error: "" };
          fetch(${JSON.stringify(url)}, {
            method: "POST",
            headers: { "content-type": "text/plain;charset=UTF-8", "x-path": "/api/chat-completion", "x-method": "post" },
            body: ${JSON.stringify(body)}
          }).then(async (res) => {
            const slot = box[id];
            slot.status = res.status;
            if (res.status !== 200 || !res.body) {
              slot.error = (await res.text()).slice(0, 300);
              slot.done = true;
              return;
            }
            const reader = res.body.getReader();
            const dec = new TextDecoder();
            let carry = "";
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              carry += dec.decode(value, { stream: true });
              const parts = carry.split("\\n");
              carry = parts.pop() || "";
              for (const p of parts) if (p.trim()) slot.buf.push(p);
            }
            if (carry.trim()) slot.buf.push(carry);
            slot.done = true;
          }).catch((err) => {
            box[id].error = String(err).slice(0, 300);
            box[id].done = true;
          });
          return JSON.stringify("started");
        })()`;

        const started = await evaluate<string>(start);
        if (started === undefined) return fail("could not start the fetch");

        const poll = async (): Promise<PageReply | undefined> =>
          evaluate<PageReply>(`JSON.stringify((() => {
            const slot = (window.__relayCalls || {})[${id}];
            if (!slot) return { status: 0, buf: [], done: true, error: "slot vanished" };
            const buf = slot.buf.splice(0);
            return { status: slot.status, buf, done: slot.done, error: slot.error };
          })())`);

        const deadline = Date.now() + 180_000;
        let status = 0;
        let lines: string[] = [];
        let done = false;

        // Wait for the header, so a non-200 is reported before any chunk is written.
        while (status === 0 && !done) {
          if (Date.now() > deadline) return fail("no response header before timeout");
          await sleep(60);
          const reply = await poll();
          if (!reply) return fail("page stopped answering");
          status = reply.status;
          lines.push(...reply.buf);
          done = reply.done;
          if (reply.error && status !== 200) break;
        }
        if (status !== 200) {
          const detail = lines.join(" ").slice(0, 200);
          return fail(`upstream returned ${status} ${detail}`);
        }

        let buffer = lines;
        const next = async (): Promise<string | null> => {
          while (buffer.length === 0) {
            if (done) return null;
            if (Date.now() > deadline) return null;
            await sleep(60);
            const reply = await poll();
            if (!reply) return null;
            buffer.push(...reply.buf);
            done = reply.done;
            if (reply.error) console.error(`chat bridge: stream ended with ${String(reply.error).slice(0, 200)}`);
          }
          return buffer.shift()!;
        };

        return {
          ok: true,
          status,
          next,
          close() {
            void evaluate(`(delete (window.__relayCalls || {})[${id}], JSON.stringify("ok"))`);
          },
        };
      };
      const next = queue.then(run, run);
      queue = next.catch(() => undefined);
      return next;
    },
    async close() {
      try {
        ws.close();
      } catch {
        /* already gone */
      }
    },
  };
}
