import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/server.ts";
import { loadConfig } from "../src/config.ts";

const TOKEN = "a".repeat(24);

let server: Server;
let base: string;

before(async () => {
  const config = loadConfig({ CLIENT_TOKENS: TOKEN, CHAT_PROFILE_DIR: "/tmp/chat-profile", PORT: "0" });
  server = createApp(config).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => new Promise<void>((r) => server.close(() => r())));

const getModels = (headers: Record<string, string> = {}) => fetch(`${base}/v1/models`, { headers });

test("no token is 401 and the list is not served", async () => {
  const res = await getModels();
  assert.equal(res.status, 401);
  assert.equal(((await res.json()) as { error: { type: string } }).error.type, "unauthorized");
});

test("wrong token is 401", async () => {
  const res = await getModels({ authorization: `Bearer ${"z".repeat(24)}` });
  assert.equal(res.status, 401);
});

test("authed request returns the models the chat app actually serves", async () => {
  const res = await getModels({ authorization: `Bearer ${TOKEN}` });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { object: string; data: { id: string; object: string; owned_by: string }[] };
  assert.equal(body.object, "list");
  assert.deepEqual(
    body.data.map((m) => m.id),
    [
      "deepseek-ai/DeepSeek-V4.1-Flash-1214",
      "zai-org/GLM-5.3",
      "zai-org/GLM-5.3-Flash",
      "moonshotai/Kimi-K3.1-Pro",
      "MiniMaxAI/MiniMax-M3.1-Flash",
    ],
  );
  assert.equal(body.data[0]!.object, "model");
  assert.equal(body.data[0]!.owned_by, "together");
});

test("an unknown path is 404 and does not reach a handler", async () => {
  const res = await fetch(`${base}/v1/nope`, { headers: { authorization: `Bearer ${TOKEN}` } });
  assert.equal(res.status, 404);
});
