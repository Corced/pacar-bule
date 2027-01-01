import type { IncomingMessage, ServerResponse } from "node:http";
import { fail, json } from "../http.ts";
import { toModelList, type Upstream } from "../upstream.ts";

export async function models(_req: IncomingMessage, res: ServerResponse, upstream: Upstream): Promise<void> {
  const result = await upstream.models();
  if (!result.ok) return fail(res, result.status, result.type, result.message);
  json(res, 200, toModelList(result.body));
}
