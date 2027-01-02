import type { IncomingMessage, ServerResponse } from "node:http";
import { fail, json } from "../http.ts";
import type { Bridge } from "../bridge.ts";
import { DONE, frame, toCompletion } from "../translate.ts";

const MAX_BODY = 1 << 20;

async function readBody(req: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) return undefined;
    chunks.push(chunk as Buffer);
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export async function chat(
  req: IncomingMessage,
  res: ServerResponse,
  bridge: Bridge,
  translate: (body: Record<string, unknown>) => { ok: true; payload: Record<string, unknown> } | { ok: false; message: string },
  charge: (tokens: number) => void,
): Promise<void> {
  const body = await readBody(req);
  if (!body) return fail(res, 400, "invalid_request", "body must be a JSON object under 1 MiB");

  const translated = translate(body);
  if (!translated.ok) return fail(res, 400, "invalid_request", translated.message);

  const model = String(body.model);
  const stream = body.stream === true;
  const call = await bridge.chat(translated.payload);
  if (!call.ok) return fail(res, call.status, call.type, call.message);

  const lines: string[] = [];
  if (stream) {
    // Headers go out only once the upstream answered 200, so an upstream failure
    // is still a JSON error instead of a broken event stream.
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    for (;;) {
      const line = await call.next();
      if (line === null) break;
      const framed = frame(line, model);
      if (!framed) continue;
      // ponytail: one chunk per polled line. Batches only if latency shows up.
      const bytes = Buffer.byteLength(framed);
      if (res.writableNeedDrain) await new Promise<void>((resolve) => res.once("drain", resolve));
      res.write(framed);
      charge(Math.ceil(bytes / 4));
      lines.push(line);
    }
    call.close();
    res.end(DONE);
    return;
  }

  for (;;) {
    const line = await call.next();
    if (line === null) break;
    lines.push(line);
  }
  call.close();
  const completion = toCompletion(lines, model);
  const bytes = Buffer.byteLength(JSON.stringify(completion));
  charge(Math.ceil(bytes / 4));
  json(res, 200, completion);
}
