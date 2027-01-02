import { test } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createLimits } from "../src/limits.ts";
import { loadConfig } from "../src/config.ts";
import { createApp } from "../src/server.ts";
import { startFakeUpstream, type FakeUpstream } from "./fake-upstream.ts";

const KEY = "k".repeat(64);
const TOKEN = "a".repeat(24);
const OTHER = "b".repeat(24);

const mkConfig = (rpm: number, tpm: number) =>
  loadConfig({ TOGETHER_API_KEY: KEY, CLIENT_TOKENS: `${TOKEN},${OTHER}`, RATE_LIMIT_RPM: String(rpm), RATE_LIMIT_TPM: String(tpm) });

let clock = 1_000_000;
const now = () => clock;

test("allows up to rpm, then refuses with a retry-after inside the minute", () => {
  clock = 1_000_000;
  const limits = createLimits(mkConfig(3, 1000), now);
  for (let i = 0; i < 3; i++) assert.deepEqual(limits.take("id1"), { allowed: true });
  const verdict = limits.take("id1");
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.reason, "rpm");
  assert.equal(verdict.retryAfter, 60);
});

test("a new window reopens after a minute", () => {
  clock = 2_000_000;
  const limits = createLimits(mkConfig(1, 1000), now);
  assert.equal(limits.take("id1").allowed, true);
  assert.equal(limits.take("id1").allowed, false);
  clock += 59_000;
  assert.equal(limits.take("id1").allowed, false);
  clock += 1_000;
  assert.equal(limits.take("id1").allowed, true);
});

test("token budget refuses once spent, and charge ignores nonsense", () => {
  clock = 3_000_000;
  const limits = createLimits(mkConfig(100, 500), now);
  assert.equal(limits.take("id1").allowed, true);
  limits.charge("id1", 400);
  assert.equal(limits.take("id1").allowed, true);
  limits.charge("id1", 100);
  const verdict = limits.take("id1");
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.reason, "tpm");
  limits.charge("id1", -5);
  limits.charge("id1", Number.NaN);
  assert.equal(limits.take("id1").allowed, false);
});

test("identities do not share counters", () => {
  clock = 4_000_000;
  const limits = createLimits(mkConfig(1, 1000), now);
  assert.equal(limits.take("id1").allowed, true);
  assert.equal(limits.take("id1").allowed, false);
  assert.equal(limits.take("id2").allowed, true);
});

let server: Server;
let upstream: FakeUpstream;
let base: string;

test("HTTP: one token hits 429 with retry-after, the other token is unaffected", async () => {
  upstream = await startFakeUpstream();
  const cfg = loadConfig({
    TOGETHER_API_KEY: KEY,
    TOGETHER_BASE_URL: upstream.url,
    CLIENT_TOKENS: `${TOKEN},${OTHER}`,
    RATE_LIMIT_RPM: "1",
    RATE_LIMIT_TPM: "100000",
    PORT: "0",
  });
  server = createApp(cfg).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const get = (token: string) => fetch(`${base}/v1/models`, { headers: { authorization: `Bearer ${token}` } });

  assert.equal((await get(TOKEN)).status, 200);
  const limited = await get(TOKEN);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  assert.equal(((await limited.json()) as { error: { type: string } }).error.type, "rate_limited");

  assert.equal((await get(OTHER)).status, 200);
  assert.equal((await get(OTHER)).status, 429);

  // healthz is never limited
  for (let i = 0; i < 3; i++) assert.equal((await fetch(`${base}/healthz`)).status, 200);

  await new Promise<void>((r) => server.close(() => r()));
  await upstream.close();
});
