import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAT_PREAMBLE } from "../src/preamble.ts";
import { DONE, frame, modelIds, modelList, parseLine, toCompletion, translate } from "../src/translate.ts";

const MODEL = "zai-org/GLM-5.3";
const CHUNK = (content: string, finish: string | null) =>
  JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: MODEL, choices: [{ index: 0, delta: { content }, finish_reason: finish }] });
const LINES = [CHUNK("Hel", null), CHUNK("lo", "stop")];

test("a known model maps to its app UUID and keeps the preamble", () => {
  const t = translate({ model: MODEL, messages: [{ role: "user", content: "hi" }] });
  assert.equal(t.ok, true);
  if (!t.ok) return;
  const messages = t.payload.messages as { role: string; content: string }[];
  assert.equal(t.payload.modelId, "96a2f7f9-d641-4c35-9c7e-d65ad1e5c6c8");
  assert.equal(messages[0]!.content, CHAT_PREAMBLE);
  assert.equal(messages[1]!.content, "hi");
  assert.equal(t.payload.stream, true);
  assert.deepEqual(t.payload.options, { task: "chat" });
});

test("a client system prompt is appended, never replacing the preamble", () => {
  const t = translate({ model: MODEL, messages: [{ role: "system", content: "be terse" }, { role: "user", content: "hi" }] });
  assert.equal(t.ok, true);
  if (!t.ok) return;
  const messages = t.payload.messages as { content: string }[];
  assert.ok(messages[0]!.content.startsWith(CHAT_PREAMBLE));
  assert.ok(messages[0]!.content.endsWith("be terse"));
  assert.equal(messages.length, 2);
});

test("unknown model, empty messages and tools are refused with 400", () => {
  assert.equal(translate({ model: "nope", messages: [{ role: "user", content: "hi" }] }).ok, false);
  assert.equal(translate({ model: MODEL, messages: [] }).ok, false);
  assert.equal(translate({ model: MODEL, messages: [{ role: "user", content: "hi" }], tools: [] }).ok, false);
  assert.match(modelIds.join(","), /GLM-5\.3/);
});

test("the model list is the registry the app serves", () => {
  const list = modelList();
  assert.equal(list.object, "list");
  assert.deepEqual(list.data.map((m) => m.id), modelIds);
});

test("every upstream line is re-framed as an OpenAI data: chunk", () => {
  const framed = frame(LINES[0]!, MODEL);
  assert.ok(framed.startsWith("data: {"));
  assert.ok(framed.endsWith("\n\n"));
  const chunk = JSON.parse(framed.slice(6).trim());
  assert.equal(chunk.object, "chat.completion.chunk");
  assert.equal(chunk.model, MODEL);
  assert.equal(chunk.choices[0].delta.content, "Hel");
  assert.equal(frame("not json", MODEL), "");
  assert.equal(DONE, "data: [DONE]\n\n");
});

test("non-stream reply joins deltas into one assistant message", () => {
  const body = toCompletion(LINES, MODEL);
  const choice = (body.choices as { message: { content: string }; finish_reason: string }[])[0]!;
  assert.equal(choice.message.content, "Hello");
  assert.equal(choice.finish_reason, "stop");
  assert.equal(body.object, "chat.completion");
  assert.equal(parseLine(""), undefined);
});

test("reasoning_content is kept alongside content", () => {
  const lines = [JSON.stringify({ id: "c1", created: 1, choices: [{ delta: { reasoning_content: "think", content: "" } }] })];
  const body = toCompletion(lines, MODEL);
  const message = (body.choices as { message: { reasoning_content?: string; content: string } }[])[0]!.message;
  assert.equal(message.reasoning_content, "think");
  assert.equal(message.content, "");
});
