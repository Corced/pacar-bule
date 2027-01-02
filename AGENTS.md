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
| `live-confirmed` | Exercised against the real chat app with a signed-in profile, result seen |
| `unproven` | Written but never exercised |
| `refuted` | Was claimed working, a run showed it isn't |

Write `stub-proven` and `live-confirmed` only right after the run that proved
them, same turn, with the command and its exit status next to the claim. When a
run contradicts a claim, mark it `refuted` in the same turn, before fixing it.

## Layout

```
src/
  index.ts        boot: env check, bridge, server listen
  server.ts       route table only; no handler bodies
  auth.ts         Bearer -> identity. The one place a token is compared
  limits.ts       in-memory fixed-window per identity
  bridge.ts       the browser trust boundary: owns Chrome + CDP, no upstream key
  translate.ts    OpenAI body <-> chat app body, model registry, stream framing
  preamble.ts     the app's verbatim system preamble
  routes/         chat.ts, models.ts, health.ts
test/
  *.test.ts       node:test files (stub bridge for chat)
docs/            OPTIONAL concept notes, one topic per file
```

`bridge.ts` is the trust boundary. Nothing outside it touches the browser
profile or the CDP socket. There is no API key.

## Secrets

The credential is `CHAT_PROFILE_DIR`, a signed-in Chrome profile directory.

- Treat that dir like a password. Never commit it, copy it into the repo, or log
  its path's contents. Never paste session cookies into chat or docs.
- Compare client tokens with `crypto.timingSafeEqual`, after length check.
- Log an identity prefix (first 6 chars) or a hash. Never a full token or key.
- An error that reaches a client is `{error:{type,message}}` with a message you
  wrote. Upstream error bodies stay in server logs.
- `.env.example` lists names and shapes, never a sample value.
- New env var: add it to `.env.example` (name only), validate it in `src/config`
  with a clear boot error.

## Request path

Every route: verify identity → rate limit → translate → call upstream → map
back. Refuse at step one, never after spending an upstream call.

Translation stays total: every OpenAI field the client may send has a defined
treatment (mapped, dropped, or refused with 400). A silently dropped field is a
bug report waiting to happen; put the decision in `STATUS.md` under the route.

Streaming: emit `data: <json>\n\n` chunks, close with `data: [DONE]\n\n`. Never
buffer a whole stream to translate it. `translate.ts` maps one upstream line at
a time; the upstream shape is measured in `STATUS.md`.

## Multi-user

Per-identity state only. Module-level mutable state shared across callers
(counter, cache keyed by nothing) is a cross-user leak: key it by identity or
drop `identity` from the import. The `models` cache is the one allowed global
(it is the same for everyone) and gets a `ponytail:` comment saying so.

## Verification

`npm run check` is the gate: typecheck, then the doc check. A route is `unproven`
until `npm test` covers it against the stub bridge, or you ran it live against a
signed-in profile and can quote the response.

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
