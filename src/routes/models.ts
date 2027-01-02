import type { IncomingMessage, ServerResponse } from "node:http";
import { json } from "../http.ts";
import { modelList } from "../translate.ts";

export async function models(_req: IncomingMessage, res: ServerResponse): Promise<void> {
  // No upstream list endpoint exists on the chat app; the registry in translate.ts is it.
  json(res, 200, modelList());
}
