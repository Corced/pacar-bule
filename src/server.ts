import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Config } from "./config.ts";
import { authenticate } from "./auth.ts";
import { fail } from "./http.ts";
import { createLimits, type Limits } from "./limits.ts";
import type { Bridge } from "./bridge.ts";
import { translate } from "./translate.ts";
import * as health from "./routes/health.ts";
import * as models from "./routes/models.ts";
import * as chat from "./routes/chat.ts";

type Handler = (req: IncomingMessage, res: ServerResponse, id: string) => void | Promise<void>;

export function createApp(config: Config, limits: Limits = createLimits(config), bridge?: Bridge): Server {
  // Route table only; handlers live in src/routes/.
  // Every authed route runs identity, then limit, then translate, then upstream.
  const routes = new Map<string, { handler: Handler; auth: boolean }>([
    ["GET /healthz", { handler: (req, res) => health.health(req, res), auth: false }],
    ["GET /v1/models", { handler: (req, res) => models.models(req, res), auth: true }],
    [
      "POST /v1/chat/completions",
      {
        handler: async (req, res, id) => {
          if (!bridge) return fail(res, 503, "upstream_unavailable", "chat session is not connected");
          await chat.chat(req, res, bridge, translate, (tokens) => limits.charge(id, tokens));
        },
        auth: true,
      },
    ],
  ]);

  return createServer((req, res) => {
    const method = req.method === "HEAD" ? "GET" : (req.method ?? "GET");
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    const route = routes.get(`${method} ${path}`);
    if (!route) return fail(res, 404, "not_found", `no route for ${req.method} ${path}`);

    let identity = "anonymous";
    if (route.auth) {
      const id = authenticate(req.headers.authorization, config.clientTokens);
      if (!id) return fail(res, 401, "unauthorized", "missing or invalid bearer token");
      identity = id;

      // Rate limit before spending an upstream call.
      const verdict = limits.take(identity);
      if (!verdict.allowed) {
        const what = verdict.reason === "rpm" ? "requests" : "tokens";
        return fail(
          res,
          429,
          "rate_limited",
          `rate limit reached: ${what} per window`,
          { "retry-after": String(verdict.retryAfter) },
        );
      }
    }

    try {
      const result = route.handler(req, res, identity);
      if (result instanceof Promise) {
        result.catch((err: unknown) => {
          // Never leak internals; details stay in the server log.
          console.error(`route ${method} ${path}: ${(err as Error)?.message ?? err}`);
          if (!res.headersSent) fail(res, 500, "server_error", "internal error");
          else res.end();
        });
      }
    } catch (err) {
      console.error(`route ${method} ${path}: ${(err as Error)?.message ?? err}`);
      if (!res.headersSent) fail(res, 500, "server_error", "internal error");
      else res.end();
    }
  });
}
