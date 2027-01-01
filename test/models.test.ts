import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/server.ts";
import { loadConfig } from "../src/config.ts";
import { startFakeUpstream, type FakeUpstream } from "./fake-upstream.ts";

const TOKEN = "a".repeat(24);
const KEY = "k".repeat(64);

let server: Server;
let upstream: FakeUpstream;
let base: string;

before(async () => {
  upstream = await startFakeUpstream();
  const config = loadConfig({
    TOGETHER_API_KEY: KEY,
    TOGETHER_BASE_URL: upstream.url,
    CLIENT_TOKENS: TOKEN,
    PORT: "0",
  });
  server = createApp(config).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await upstream.close();
});

const getModels = (headers: Record<string, string> = {}) => fetch(`${base}/v1/models`, { headers });

test("no token is 401 and never reaches upstream", async () => {
  const before = upstream.calls.length;
  const res = await getModels();
  assert.equal(res.status, 401);
  assert.equal(((await res.json()) as { error: { type: string } }).error.type, "unauthorized");
  assert.equal(upstream.calls.length, before);
});

test("wrong token is 401 and never reaches upstream", async () => {
  const before = upstream.calls.length;
  const res = await getModels({ authorization: `Bearer ${"z".repeat(24)}` });
  assert.equal(res.status, 401);
  assert.equal(upstream.calls.length, before);
});

test("authed request returns an OpenAI-shaped list and sends the key upstream", async () => {
  const res = await getModels({ authorization: `Bearer ${TOKEN}` });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { object: string; data: { id: string; object: string; type?: string }[] };
  assert.equal(body.object, "list");
  assert.deepEqual(
    body.data.map((m) => m.id),
    ["meta-llama/Llama-3-8b", "togethercomputer/m2r"],
  );
  assert.equal(body.data[0]!.object, "model");
  assert.equal(body.data[0]!.type, "chat");
  assert.equal("type" in body.data[1]!, false);

  const last = upstream.calls.at(-1)!;
  assert.equal(last.path, "/models");
  assert.equal(last.authorization, `Bearer ${KEY}`);
});

test("second call is served from cache, no extra upstream hit", async () => {
  const before = upstream.calls.length;
  const res = await getModels({ authorization: `Bearer ${TOKEN}` });
  assert.equal(res.status, 200);
  assert.equal(upstream.calls.length, before);
});

test("upstream failure is a 502 with our message, not the upstream body", async () => {
  // Fresh app so the cache is empty for this check.
  const fresh = await startFakeUpstream();
  fresh.failNext = 429;
  const cfg = loadConfig({
    TOGETHER_API_KEY: KEY,
    TOGETHER_BASE_URL: fresh.url,
    CLIENT_TOKENS: TOKEN,
    PORT: "0",
  });
  const s = createApp(cfg).listen(0);
  await new Promise((r) => s.once("listening", r));
  const b = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;

  const res = await fetch(`${b}/v1/models`, { headers: { authorization: `Bearer ${TOKEN}` } });
  assert.equal(res.status, 502);
  const text = await res.text();
  assert.match(text, /upstream_error/);
  assert.doesNotMatch(text, /internal upstream detail/);

  await new Promise<void>((r) => s.close(() => r()));
  await fresh.close();
});
