import type { IncomingMessage, ServerResponse } from "node:http";
import { json } from "../http.ts";

export function health(_req: IncomingMessage, res: ServerResponse): void {
  json(res, 200, { ok: true });
}
