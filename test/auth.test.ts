import { test } from "node:test";
import assert from "node:assert/strict";
import { authenticate, identityOf } from "../src/auth.ts";

const TOKEN = "a".repeat(24);
const OTHER = "b".repeat(24);
const tokens = [OTHER, TOKEN];

test("a correct bearer token yields its identity", () => {
  assert.equal(authenticate(`Bearer ${TOKEN}`, tokens), identityOf(TOKEN));
});

test("identity is a stable 12-char hash, not the token", () => {
  const id = identityOf(TOKEN);
  assert.equal(id.length, 12);
  assert.equal(identityOf(TOKEN), id);
  assert.notEqual(identityOf(OTHER), id);
  assert.ok(!id.includes(TOKEN));
  assert.ok(!TOKEN.includes(id));
});

test("wrong token, missing header, bad scheme all return null", () => {
  assert.equal(authenticate(`Bearer ${"c".repeat(24)}`, tokens), null);
  assert.equal(authenticate(undefined, tokens), null);
  assert.equal(authenticate("", tokens), null);
  assert.equal(authenticate(`Basic ${TOKEN}`, tokens), null);
  assert.equal(authenticate(`Bearer ${TOKEN} extra`, tokens), null);
});

test("scheme is case-insensitive and whitespace tolerated", () => {
  assert.equal(authenticate(`  bearer   ${TOKEN}  `, tokens), identityOf(TOKEN));
});

test("empty token list authenticates nobody", () => {
  assert.equal(authenticate(`Bearer ${TOKEN}`, []), null);
});
