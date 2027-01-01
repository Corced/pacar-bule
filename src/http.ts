import type { ServerResponse } from "node:http";

export function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

/** Every error the client sees is a message we wrote, never an upstream body. */
export function fail(res: ServerResponse, status: number, type: string, message: string): void {
  json(res, status, { error: { type, message } });
}
