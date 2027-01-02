import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigError, loadConfig } from "../src/config.ts";

const valid = {
  CLIENT_TOKENS: "a".repeat(24),
  CHAT_PROFILE_DIR: "/tmp/chat-profile",
  NODE_ENV: "development",
};

test("defaults fill in when optional vars are absent", () => {
  const c = loadConfig(valid);
  assert.equal(c.port, 8080);
  assert.equal(c.rateLimitRpm, 60);
  assert.equal(c.logLevel, "info");
  assert.equal(c.chatOrigin, "https://chat.together.ai");
  assert.equal(c.chatCdpPort, 9222);
  assert.deepEqual(c.clientTokens, ["a".repeat(24)]);
});

test("a signed-in chat profile dir is required", () => {
  assert.throws(() => loadConfig({ ...valid, CHAT_PROFILE_DIR: "" }), /CHAT_PROFILE_DIR/);
});

test("several donors are split on commas, one CDP port each", () => {
  const c = loadConfig({ ...valid, CHAT_PROFILE_DIR: " /a , /b ,, /c " });
  assert.deepEqual(c.chatProfileDirs, ["/a", "/b", "/c"]);
  assert.equal(c.chatCdpPort, 9222);
});

test("a profile list that overruns the port range is refused", () => {
  const dirs = Array.from({ length: 4 }, (_, i) => `/p${i}`).join(",");
  assert.throws(() => loadConfig({ ...valid, CHAT_PROFILE_DIR: dirs, CHAT_CDP_PORT: "65534" }), /one port per profile/);
});

test("no API key is read; the profile is the credential", () => {
  // A stray key in the environment must not turn into a config field.
  const c = loadConfig({ ...valid, TOGETHER_API_KEY: "k".repeat(64) });
  assert.equal("togetherApiKey" in c, false);
  assert.equal("togetherBaseUrl" in c, false);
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
