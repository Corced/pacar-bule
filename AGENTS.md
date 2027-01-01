# AGENTS.md

Public multi-user relay from a TogetherAI upstream to an OpenAI-compatible API.
Node 24 + TypeScript. `README.md` holds the contract; `STATUS.md` holds what is
actually proven. Read `STATUS.md` before claiming any route works.

## Source of truth

`STATUS.md` is the only place that says whether a route works. Code, tests and
logs don't move a route's status: only a run does.

| Word | Means |
|---|---|
| `stub-proven` | Exercised against a local stub upstream, end to end |
| `live-confirmed` | Exercised against real Together with a real key, result seen |
| `unproven` | Written but never exercised |
| `refuted` | Was claimed working, a run showed it isn't |

Write `stub-proven` and `live-confirmed` only right after the run that proved
them, same turn, with the command and its exit status next to the claim. When a
run contradicts a claim, mark it `refuted` in the same turn, before fixing it.

## Layout

```
src/
  index.ts        boot: env check, server listen
  server.ts       route table only; no handler bodies
  auth.ts         Bearer -> identity. The one place a token is compared
  limits.ts       in-memory fixed-window per identity
  upstream.ts     the only module holding TOGETHER_API_KEY
  routes/         chat.ts, completions.ts, models.ts, health.ts
  sse.ts          upstream stream -> OpenAI chunk mapping
test/
  fake-upstream.ts  local stub that speaks the upstream shape
  *.test.ts         node:test files
docs/            OPTIONAL concept notes, one topic per file
```

`upstream.ts` is the trust boundary. Nothing outside it reads the key.

## Secrets

The key lives in `env.TOGETHER_API_KEY`, in memory, and nowhere else.

- Compare tokens with `crypto.timingSafeEqual`, after length check.
- Log an identity prefix (first 6 chars) or a hash. Never a full token or key.
- An error that reaches a client is `{error:{type,message}}` with a message you
  wrote. Upstream error bodies are passed through only after stripping headers;
  upstream request details stay in server logs.
- `.env.example` lists names and shapes. A shape is "64 chars", never a sample
  value.
- New env var: add it to `.env.example` (name only), validate it in `src/config`
  with a clear boot error.

## Request path

Every route: verify identity → rate limit → translate → call upstream → map
back. Refuse at step one, never after spending an upstream call.

Translation stays total: every OpenAI field the client may send has a defined
treatment (mapped, dropped, or refused with 400). A silently dropped field is a
bug report waiting to happen; put the decision in `STATUS.md` under the route.

Streaming: emit `data: <json>\n\n` chunks, close with `data: [DONE]\n\n`. Never
buffer a whole stream to translate it. `sse.ts` maps events; a mapping it does
not know is forwarded as-is, not invented.

## Multi-user

Per-identity state only. Module-level mutable state shared across callers
(counter, cache keyed by nothing) is a cross-user leak: key it by identity or
drop `identity` from the import. The `models` cache is the one allowed global
(it is the same for everyone) and gets a `ponytail:` comment saying so.

## Verification

`npm run check` is the gate: typecheck, then the doc check. A route is `unproven`
until `npm test` covers it against `test/fake-upstream.ts`, or you ran it live
and can quote the response.

`check` passes only when `STATUS.md` has no route that is both `unproven` and
listed as shipped in `README.md`. Two ways to clear that: prove it, or move it
out of the shipped list. Don't delete the row.

Run order for a change: `npm run check`, then the narrow test file for the area
you touched, then the one endpoint you changed through `curl`. Quote exact
commands and exit statuses in your report.

## Scope discipline

v1 is `GET /healthz`, `GET /v1/models`, `POST /v1/chat/completions` (SSE and
non-stream), `POST /v1/completions` (non-stream). Anything else: `/v1/embeddings`,
`/v1/images`, accounts, dashboards, the hashed token store, per-user upstream
keys, the web UI. Those are planned in `STATUS.md` as `unproven` placeholders,
and a request for them gets a one-line "not in v1 — say the word and I'll add
it", not code.

The UI in `example/` is reference screenshots, not a spec.
