import { test } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/server.ts";
import { loadConfig } from "../src/config.ts";
import { createPool, type Bridge, type ChatStart, type Donor } from "../src/bridge.ts";

const TOKEN = "a".repeat(24);
const MODEL = "zai-org/GLM-5.3";
const CHUNK = (content: string, finish: string | null) =>
  JSON.stringify({ id: "c1", created: 1, model: MODEL, choices: [{ index: 0, delta: { content }, finish_reason: finish }] });

/** Marks the page fetch the way the real one does: header first, then lines. */
const fakeBridge = (status: number, lines: string[]): Bridge & { seen: unknown[] } => {
  const seen: unknown[] = [];
  return {
    seen,
    async chat(payload: unknown): Promise<ChatStart> {
      seen.push(payload);
      if (status !== 200) return { ok: false, status: 502, type: "upstream_error", message: `upstream returned ${status}`, upstreamStatus: status };
      let i = 0;
      return { ok: true, status, next: async () => (i < lines.length ? lines[i++]! : null), close() {} };
    },
    async close() {},
  };
};

/** A donor that answers with a fixed status and records the payloads it got. */
const fakeDonor = (name: string, statuses: number[]): Donor & { calls: number; payloads: unknown[] } => {
  let alive = true;
  const donor = {
    get alive() {
      return alive;
    },
    async retire() {
      alive = false;
    },
    calls: 0,
    payloads: [] as unknown[],
    async call(payload: unknown): Promise<ChatStart> {
      donor.calls++;
      donor.payloads.push(payload);
      const status = statuses[Math.min(donor.calls - 1, statuses.length - 1)]!;
      if (status !== 200) {
        return { ok: false, status: 502, type: "upstream_error", message: `upstream returned ${status}`, upstreamStatus: status };
      }
      let i = 0;
      return { ok: true, status, next: async () => (i === 0 ? `${name}` : null), close() {} };
    },
    async close() {
      alive = false;
    },
  };
  return donor;
};

const start = (b?: Bridge) => {
  const config = loadConfig({ CLIENT_TOKENS: TOKEN, CHAT_PROFILE_DIR: "/tmp/chat-profile", PORT: "0" });
  return createApp(config, undefined, b).listen(0);
};

const listen = async (s: Server): Promise<string> => {
  await new Promise((r) => s.once("listening", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

const ok = [CHUNK("Hel", null), CHUNK("lo", "stop")];

test("pool round-robins across live donors", async () => {
  const a = fakeDonor("a", [200]);
  const b = fakeDonor("b", [200]);
  const pool = createPool([a, b]);
  const first = await pool.chat({});
  const second = await pool.chat({});
  assert.equal(first.ok && (await first.next()), "a");
  assert.equal(second.ok && (await second.next()), "b");
  assert.equal(a.calls, 1);
  assert.equal(b.calls, 1);
});

test("a retired donor is skipped and the call fails over to the next", async () => {
  const dead = fakeDonor("dead", [401]);
  const good = fakeDonor("good", [200]);
  const pool = createPool([dead, good]);

  const first = await pool.chat({});
  assert.equal(first.ok, true);
  assert.equal(first.ok && (await first.next()), "good");
  assert.equal(dead.alive, false);

  // Second call never touches the retired donor.
  const second = await pool.chat({});
  assert.equal(second.ok, true);
  assert.equal(dead.calls, 1);
  assert.equal(good.calls, 2);
});

test("a 404 on one donor tries the next without retiring it", async () => {
  const throttled = fakeDonor("throttled", [404]);
  const good = fakeDonor("good", [200]);
  const pool = createPool([throttled, good]);

  const result = await pool.chat({});
  assert.equal(result.ok, true);
  assert.equal(result.ok && (await result.next()), "good");
  assert.equal(throttled.alive, true);
  assert.equal(good.calls, 1);
});

test("a 404 on every donor is reported as 404, not 503", async () => {
  const a = fakeDonor("a", [404]);
  const b = fakeDonor("b", [404]);
  const pool = createPool([a, b]);

  const result = await pool.chat({});
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.upstreamStatus, 404);
  assert.equal(a.alive, true);
  assert.equal(b.alive, true);
});

test("a transport failure fails over without retiring the donor", async () => {
  let retired = false;
  const flaky: Donor = {
    alive: true,
    async call(): Promise<ChatStart> {
      return { ok: false, status: 502, type: "upstream_error", message: "chat session unavailable" };
    },
    async retire() {
      retired = true;
    },
    async close() {},
  };
  const good = fakeDonor("good", [200]);
  const pool = createPool([flaky, good]);

  const result = await pool.chat({});
  assert.equal(result.ok, true);
  assert.equal(retired, false);
  assert.equal(good.calls, 1);
});

test("a pool with every donor retired answers 503", async () => {
  const a = fakeDonor("a", [401]);
  const pool = createPool([a]);
  await pool.chat({});
  const result = await pool.chat({});
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.status, 503);
});

test("no token is 401 and never reaches the bridge", async () => {
  const bridge = fakeBridge(200, ok);
  const server = start(bridge);
  const base = await listen(server);

  const res = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(res.status, 401);
  assert.equal(bridge.seen.length, 0);

  await new Promise<void>((r) => server.close(() => r()));
});

test("unknown model is 400 and never reaches the bridge", async () => {
  const bridge = fakeBridge(200, ok);
  const server = start(bridge);
  const base = await listen(server);

  const res = await post(base, { model: "nope", messages: [{ role: "user", content: "hi" }] });
  assert.equal(res.status, 400);
  assert.equal(bridge.seen.length, 0);

  await new Promise<void>((r) => server.close(() => r()));
});

test("non-stream returns an OpenAI completion built from the upstream lines", async () => {
  const bridge = fakeBridge(200, ok);
  const server = start(bridge);
  const base = await listen(server);

  const res = await post(base, { model: MODEL, messages: [{ role: "user", content: "hi" }] });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { object: string; choices: { message: { content: string } }[] };
  assert.equal(body.object, "chat.completion");
  assert.equal(body.choices[0]!.message.content, "Hello");
  assert.equal((bridge.seen.at(-1) as { modelId: string }).modelId, "96a2f7f9-d641-4c35-9c7e-d65ad1e5c6c8");

  await new Promise<void>((r) => server.close(() => r()));
});

test("stream returns data: chunks terminated by [DONE]", async () => {
  const bridge = fakeBridge(200, ok);
  const server = start(bridge);
  const base = await listen(server);

  const res = await post(base, { model: MODEL, stream: true, messages: [{ role: "user", content: "hi" }] });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
  const text = await res.text();
  assert.match(text, /^data: \{/);
  assert.ok(text.endsWith("data: [DONE]\n\n"));
  const joined = text
    .split("\n\n")
    .filter((l) => l.startsWith("data: {") )
    .map((l) => JSON.parse(l.slice(6)).choices[0].delta.content)
    .join("");
  assert.equal(joined, "Hello");

  await new Promise<void>((r) => server.close(() => r()));
});

test("an upstream failure is a JSON error, never a broken event stream", async () => {
  const bridge = fakeBridge(500, []);
  const server = start(bridge);
  const base = await listen(server);

  const res = await post(base, { model: MODEL, stream: true, messages: [{ role: "user", content: "hi" }] });
  assert.equal(res.status, 502);
  assert.match(res.headers.get("content-type") ?? "", /application\/json/);
  const body = (await res.json()) as { error: { type: string; message: string } };
  assert.equal(body.error.type, "upstream_error");
  assert.equal(body.error.message, "upstream returned 500");

  await new Promise<void>((r) => server.close(() => r()));
});

test("no bridge means 503, not a crash", async () => {
  const server = start(undefined);
  const base = await listen(server);

  const res = await post(base, { model: MODEL, messages: [{ role: "user", content: "hi" }] });
  assert.equal(res.status, 503);
  assert.equal(((await res.json()) as { error: { type: string } }).error.type, "upstream_unavailable");

  await new Promise<void>((r) => server.close(() => r()));
});

const post = (base: string, body: unknown) =>
  fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  });
