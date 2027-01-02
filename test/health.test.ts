import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/server.ts";
import { loadConfig } from "../src/config.ts";

let server: Server;
let base: string;

before(async () => {
  const config = loadConfig({ CLIENT_TOKENS: "", CHAT_PROFILE_DIR: "/tmp/chat-profile", PORT: "0" });
  server = createApp(config).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => new Promise<void>((r) => server.close(() => r())));

test("GET /healthz is ok without auth", async () => {
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.match(res.headers.get("content-type") ?? "", /application\/json/);
});

test("unknown route is a JSON 404", async () => {
  const res = await fetch(`${base}/nope`, { method: "POST" });
  assert.equal(res.status, 404);
  assert.equal(((await res.json()) as { error: { type: string } }).error.type, "not_found");
});
