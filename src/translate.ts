// Upstream chat session -> OpenAI shapes. Pure functions; no socket here.
import { CHAT_PREAMBLE } from "./preamble.ts";

/** OpenAI body -> the chat app's body. Undefined means "refuse with 400". */
export type Translation = { ok: true; payload: Record<string, unknown> } | { ok: false; message: string };

// The app's model picker: UUID -> Together model name. Names are what callers use;
// the UUID is what the endpoint takes, so this table is the whole contract.
const MODELS: Record<string, string> = {
  "deepseek-ai/DeepSeek-V4.1-Flash-1214": "af861e74-14f6-45f2-9d58-80acd180db35",
  "zai-org/GLM-5.3": "96a2f7f9-d641-4c35-9c7e-d65ad1e5c6c8",
  "zai-org/GLM-5.3-Flash": "e393369a-ec64-4f0d-aece-603a63c123f8",
  "moonshotai/Kimi-K3.1-Pro": "70c2c084-e1ca-42ce-8862-1073c2272949",
  "MiniMaxAI/MiniMax-M3.1-Flash": "fae991a1-4a9a-40d8-bf8b-bcc080020cf0",
};

export const modelIds = Object.keys(MODELS);

/** No upstream list endpoint exists on the chat app, so this is the registry itself. */
export const modelList = () => ({
  object: "list" as const,
  data: modelIds.map((id) => ({ id, object: "model" as const, owned_by: "together" })),
});

type Message = { role?: unknown; content?: unknown };

const text = (m: Message): string => {
  if (typeof m.content === "string") return m.content;
  if (Array.isArray(m.content)) {
    return m.content
      .map((p) => (p && typeof p === "object" && (p as { type?: string }).type === "text" ? String((p as { text?: unknown }).text ?? "") : ""))
      .join("");
  }
  return "";
};

export function translate(body: Record<string, unknown>): Translation {
  const model = typeof body.model === "string" ? body.model : "";
  const id = MODELS[model];
  if (!id) return { ok: false, message: `unknown model; try one of ${modelIds.join(", ")}` };

  const messages = Array.isArray(body.messages) ? (body.messages as Message[]) : [];
  if (messages.length === 0) return { ok: false, message: "messages must not be empty" };
  // Named so the caller learns the gap instead of getting a silently ignored field.
  if (body.tools || body.functions) return { ok: false, message: "tools are not supported by this upstream" };
  if (body.n !== undefined) return { ok: false, message: "n is not supported" };

  // The app sends exactly one system message and the endpoint 404s without it, so a
  // client system prompt is appended to the preamble rather than replacing it.
  const system = messages.filter((m) => m.role === "system").map(text).join("\n\n");
  const turns = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: text(m) }));
  if (turns.length === 0) return { ok: false, message: "messages must contain a user turn" };

  return {
    ok: true,
    payload: {
      modelId: id,
      temperature: typeof body.temperature === "number" ? body.temperature : 1,
      topP: typeof body.top_p === "number" ? body.top_p : 0.95,
      // ponytail: max_tokens and stop are dropped; the app has no field for them and
      // the upstream endpoint ignores unknown keys, so refusing would only break clients.
      messages: [{ role: "system", content: system ? `${CHAT_PREAMBLE}\n\n${system}` : CHAT_PREAMBLE }, ...turns],
      stream: true,
      options: { task: "chat" },
    },
  };
}

export type UpstreamChunk = {
  id?: string;
  created?: number;
  choices?: { delta?: Record<string, unknown>; finish_reason?: string | null }[];
};

export const parseLine = (line: string): UpstreamChunk | undefined => {
  const trimmed = line.trim();
  if (!trimmed) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" ? (parsed as UpstreamChunk) : undefined;
  } catch {
    return undefined;
  }
};

/** The app streams bare newline-delimited chunks; we re-frame one line at a time. */
export const frame = (line: string, model: string): string => {
  const chunk = parseLine(line);
  if (!chunk) return "";
  const choice = chunk.choices?.[0];
  return `data: ${JSON.stringify({
    id: chunk.id ?? `chatcmpl-${chunk.created ?? 0}`,
    object: "chat.completion.chunk",
    created: chunk.created ?? 0,
    model,
    choices: [{ index: 0, delta: choice?.delta ?? {}, finish_reason: choice?.finish_reason ?? null }],
  })}\n\n`;
};

export const DONE = "data: [DONE]\n\n";

const finishReason = (raw: string | null | undefined): string => (raw === null || raw === undefined ? "stop" : raw);

export function toCompletion(lines: string[], model: string): Record<string, unknown> {
  const chunks = lines.map(parseLine).filter((c): c is UpstreamChunk => c !== undefined);
  const pick = (key: "content" | "reasoning_content") =>
    chunks.map((c) => String(c.choices?.[0]?.delta?.[key] ?? "")).join("");
  const last = chunks[chunks.length - 1];
  const reasoning = pick("reasoning_content");
  return {
    id: chunks[0]?.id ?? `chatcmpl-${Date.now()}`,
    object: "chat.completion",
    created: chunks[0]?.created ?? Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: pick("content"), ...(reasoning ? { reasoning_content: reasoning } : {}) },
        finish_reason: finishReason(last?.choices?.[0]?.finish_reason),
      },
    ],
    usage: null,
  };
}
