// The only module holding the upstream key.
import type { Config } from "./config.ts";

export type UpstreamCall = { ok: true; body: unknown } | { ok: false; status: number; type: string; message: string };

export type Upstream = {
  models(): Promise<UpstreamCall>;
};

const CACHE_MS = 30_000;

export function createUpstream(config: Config): Upstream {
  const url = (path: string) => `${config.togetherBaseUrl.replace(/\/+$/, "")}${path}`;
  const auth = { authorization: `Bearer ${config.togetherApiKey}` };

  // ponytail: one global cache, same list for every caller. Per-identity if it ever differs.
  let cached: { at: number; body: unknown } | undefined;

  const call = async (path: string): Promise<UpstreamCall> => {
    let res: Response;
    try {
      res = await fetch(url(path), { headers: auth, signal: AbortSignal.timeout(15_000) });
    } catch (err) {
      // Upstream request details stay in server logs; the caller gets a message we wrote.
      console.error(`upstream ${path}: ${(err as Error).message}`);
      return { ok: false, status: 502, type: "upstream_unavailable", message: "upstream request failed" };
    }
    if (!res.ok) {
      console.error(`upstream ${path}: ${res.status} ${(await res.text()).slice(0, 500)}`);
      return { ok: false, status: 502, type: "upstream_error", message: `upstream returned ${res.status}` };
    }
    return { ok: true, body: await res.json() };
  };

  return {
    async models(): Promise<UpstreamCall> {
      if (cached && Date.now() - cached.at < CACHE_MS) return { ok: true, body: cached.body };
      const result = await call("/models");
      if (result.ok) cached = { at: Date.now(), body: result.body };
      return result;
    },
  };
}

/** The subset of Together's /models shape we pass on. */
export type ModelList = { object: "list"; data: { id: string; object: "model"; type?: string }[] };

export const toModelList = (body: unknown): ModelList => {
  const raw = Array.isArray((body as { data?: unknown })?.data) ? ((body as { data: unknown[] }).data as unknown[]) : [];
  return {
    object: "list",
    data: raw
      .map((m) => ({ id: (m as { id?: unknown })?.id, type: (m as { type?: unknown })?.type as string | undefined }))
      .filter((m): m is { id: string; type: string | undefined } => typeof m.id === "string")
      .map((m) => ({ id: m.id, object: "model" as const, ...(m.type ? { type: m.type } : {}) })),
  };
};
