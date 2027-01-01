import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigError, loadConfig } from "../src/config.ts";

const valid = { TOGETHER_API_KEY: "k".repeat(64), CLIENT_TOKENS: "a".repeat(24), NODE_ENV: "development" };

test("defaults fill in when optional vars are absent", () => {
  const c = loadConfig(valid);
  assert.equal(c.port, 8080);
  assert.equal(c.togetherBaseUrl, "https://api.together.xyz/v1");
  assert.equal(c.rateLimitRpm, 60);
  assert.equal(c.logLevel, "info");
  assert.deepEqual(c.clientTokens, ["a".repeat(24)]);
});

test("a key is required", () => {
  assert.throws(() => loadConfig({ ...valid, TOGETHER_API_KEY: "" }), ConfigError);
});

test("short client tokens are refused", () => {
  assert.throws(() => loadConfig({ ...valid, CLIENT_TOKENS: "short" }), /shorter than 24/);
});

test("production refuses an empty token list", () => {
  assert.throws(() => loadConfig({ ...valid, NODE_ENV: "production", CLIENT_TOKENS: "" }), /open relay/);
});

test("development allows an empty token list", () => {
  assert.deepEqual(loadConfig({ ...valid, CLIENT_TOKENS: "" }).clientTokens, []);
});

test("bad numbers and log level are collected, not thrown one at a time", () => {
  try {
    loadConfig({ ...valid, PORT: "-1", RATE_LIMIT_RPM: "x", LOG_LEVEL: "loud" });
    assert.fail("expected ConfigError");
  } catch (err) {
    assert.ok(err instanceof ConfigError);
    assert.equal(err.problems.length, 3);
  }
});
