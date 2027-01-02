// The one place that owns Chrome processes and talks CDP to them.
// There is no API key here: the upstream is the signed-in chat web app, so each
// browser profile *is* a donor credential. Losing the profile logs that donor out.
import { spawn } from "node:child_process";
import type { Config } from "./config.ts";

export type ChatStart =
  | { ok: true; status: number; next(): Promise<string | null>; close(): void }
  | { ok: false; status: number; type: string; message: string; upstreamStatus?: number };

type Cdp = (method: string, params?: Record<string, unknown>) => Promise<any>;
type PageReply = { status: number; buf: string[]; done: boolean; error?: string };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Statuses that mean this donor's session is no longer usable. */
const DEAD = new Set([401, 403, 429]);

async function connect(port: number, timeoutMs = 40_000): Promise<WebSocket> {
  const deadline = Date.now() + timeoutMs;
  let lastErr = "";
  while (Date.now() < deadline) {
    try {
      const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
      const page = list.find((t) => t.type === "page");
      if (page) {
        // `/json/list` can advertise a target a beat before the socket accepts the
        // upgrade — two browsers booting at once hit this. Retry, don't give up.
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        const opened = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), 5_000);
          ws.onopen = () => {
            clearTimeout(timer);
            resolve(true);
          };
          ws.onerror = () => {
            clearTimeout(timer);
            resolve(false);
          };
        });
        if (opened) {
          ws.onopen = null;
          ws.onerror = null;
          return ws;
        }
        try {
          ws.close();
        } catch {
          /* never opened */
        }
        lastErr = "cdp socket refused the upgrade";
      }
    } catch (err) {
      lastErr = (err as Error).message;
    }
    await sleep(500);
  }
  throw new Error(`cdp did not come up on :${port} (${lastErr || "no page target"})`);
}

export type Donor = {
  /** One donor: its own browser, its own queue. */
  call(payload: unknown): Promise<ChatStart>;
  /** Drop this donor for good: its session is gone or its browser died. */
  retire(): Promise<void>;
  close(): Promise<void>;
  readonly alive: boolean;
};

export type Bridge = {
  /** Starts one upstream call on a donor and streams its lines. */
  chat(payload: unknown): Promise<ChatStart>;
  close(): Promise<void>;
};

/** Picks donors round-robin, retires one on 401/403/429, skips to the next. */
export function createPool(donors: Donor[]): Bridge {
  let cursor = 0;

  return {
    async chat(payload: unknown): Promise<ChatStart> {
      let last: ChatStart | undefined;
      for (let i = 0; i < donors.length; i++) {
        let picked: Donor | undefined;
        for (let k = 0; k < donors.length; k++) {
          const d = donors[(cursor + k) % donors.length]!;
          if (d.alive) {
            picked = d;
            cursor = (cursor + k + 1) % donors.length;
            break;
          }
        }
        if (!picked) break;

        const result = await picked.call(payload);
        if (result.ok) return result;
        last = result;

        if (result.upstreamStatus !== undefined && DEAD.has(result.upstreamStatus)) {
          await picked.retire();
          console.error(`chat pool: donor ${donors.indexOf(picked)} retired (upstream ${result.upstreamStatus})`);
          continue;
        }
        // 404 is ambiguous: a throttled session and a bad payload look identical
        // from here (both empty body, Vercel-matched path). Try the next donor;
        // if every donor says 404, it really was the payload.
        if (result.upstreamStatus === 404) {
          last ??= result;
          continue;
        }
        // A transport hiccup (no response status) is worth the next donor; a
        // payload rejection (500) is the caller's problem and must not be retried.
        if (result.upstreamStatus === undefined) continue;
        return result;
      }
      return last ?? { ok: false, status: 503, type: "upstream_unavailable", message: "no chat session available" };
    },

    async close() {
      for (const d of donors) await d.close();
    },
  };
}

async function openDonor(config: Config, profileDir: string, port: number): Promise<Donor> {
  let alive = true;
  const child = spawn(
    config.chatBrowserPath,
    [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      config.chatOrigin,
    ],
    { stdio: "ignore", detached: true },
  );
  child.unref();

  const ws = await connect(port);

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
      // A donor whose browser died never answers, so every call needs a ceiling or
      // the whole pool waits behind one corpse.
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ __timeout: true });
      }, 15_000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async <T>(expression: string): Promise<T | undefined> => {
    const reply = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (reply?.__timeout) {
      alive = false;
      console.error(`chat donor :${port}: cdp timed out, retiring donor`);
      try {
        ws.close();
      } catch {
        /* already gone */
      }
      return undefined;
    }
    if (reply?.result?.exceptionDetails) {
      console.error(`chat donor :${port}: evaluate failed: ${String(reply.result.exceptionDetails.text).slice(0, 200)}`);
      return undefined;
    }
    const value = reply?.result?.result?.value;
    return typeof value === "string" ? (JSON.parse(value) as T) : undefined;
  };

  await cdp("Runtime.enable", {});
  // Clerk mints the session JWT in-page; give the boot scripts a moment.
  await sleep(config.chatBootWaitMs);

  // One page per donor: its calls serialize on its own queue, so callers do not
  // wait on each other and the page's patched fetch is what signs the request.
  let queue: Promise<unknown> = Promise.resolve();
  let callId = 0;

  const fail = (detail: string, upstreamStatus?: number): ChatStart => {
    console.error(`chat donor :${port}: ${detail}`);
    return { ok: false, status: 502, type: "upstream_error", message: "chat session unavailable", upstreamStatus };
  };

  const run = async (payload: unknown): Promise<ChatStart> => {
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
    let lastError = "";
    const lines: string[] = [];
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
      if (reply.error) lastError = reply.error;
      if (reply.error && status !== 200) break;
    }
    if (status !== 200) {
      const detail = (lines.join(" ") || lastError).slice(0, 200);
      return fail(`upstream returned ${status} ${detail}`, status);
    }

    const buffer = lines;
    const next = async (): Promise<string | null> => {
      while (buffer.length === 0) {
        if (done) return null;
        if (Date.now() > deadline) return null;
        await sleep(60);
        const reply = await poll();
        if (!reply) return null;
        buffer.push(...reply.buf);
        done = reply.done;
        if (reply.error) console.error(`chat donor :${port}: stream ended with ${String(reply.error).slice(0, 200)}`);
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

  const donor: Donor = {
    get alive() {
      return alive;
    },
    async retire() {
      alive = false;
      const wasOpen = ws.readyState === WebSocket.OPEN;
      try {
        ws.close();
      } catch {
        /* already gone */
      }
      // A retired donor frees its port; the profile stays on disk for the operator.
      if (wasOpen) console.error(`chat donor :${port}: retired, browser left running for inspection`);
    },
    call(payload: unknown): Promise<ChatStart> {
      const next = queue.then(
        () => run(payload),
        () => run(payload),
      );
      queue = next.catch(() => undefined);
      return next;
    },
    async close() {
      alive = false;
      try {
        ws.close();
      } catch {
        /* already gone */
      }
    },
  };
  return donor;
}

export async function createBridge(config: Config): Promise<Bridge> {
  const opened = await Promise.allSettled(
    config.chatProfileDirs.map((dir, i) => openDonor(config, dir, config.chatCdpPort + i)),
  );

  const donors: Donor[] = [];
  opened.forEach((result, i) => {
    if (result.status === "fulfilled") donors.push(result.value);
    else console.error(`chat bridge: donor ${i} failed to start: ${(result.reason as Error)?.message ?? result.reason}`);
  });
  if (donors.length === 0) throw new Error("no chat donor could be started; check CHAT_PROFILE_DIR and CHAT_BROWSER_PATH");

  return createPool(donors);
}
