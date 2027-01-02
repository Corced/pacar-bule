# STATUS

Nothing is built yet. Every row below is `unproven` except where noted.

## Routes

| Route | Status | Evidence |
|---|---|---|
| GET /healthz | stub-proven | `npm run check` exit 0 (test/health.test.ts); live boot on :18097 → 200 `{"ok":true}` from 127.0.0.1, localhost, [::1] |
| GET /v1/models | stub-proven | `npm run check` exit 0 (test/models.test.ts); live boot :18094 with a local stub upstream: 401 no token, 401 wrong token, 200 OpenAI-shaped list with token, 502 on upstream 429 with our message only |
| POST /v1/chat/completions (non-stream) | unproven | — |
| POST /v1/chat/completions (SSE) | unproven | — |
| POST /v1/completions (non-stream) | unproven | — |

## Infrastructure

| Piece | Status | Evidence |
|---|---|---|
| env validation + boot refusal (empty CLIENT_TOKENS in production) | stub-proven | `npm run check` exit 0 (test/config.test.ts); `NODE_ENV=production node src/index.ts` with no env → exit 1, both problems listed |
| Bearer auth (timing-safe compare) | stub-proven | `npm run check` exit 0 (test/auth.test.ts: sha256 + timingSafeEqual over every candidate, no early exit, 12-char hash identity); live :18094 -> 401 on missing and wrong token |
| in-memory per-token rate limit (RPM, TPM) | stub-proven | `npm run check` exit 0 (test/limits.test.ts: fixed 60s window, per identity, 429 + retry-after, tpm charge); live boot :18094 rpm=1: tokenA 200 then 429 retry-after 60, tokenB 200 then 429, healthz 200 always |
| upstream client holding TOGETHER_API_KEY | stub-proven | `npm run check` exit 0 (test/models.test.ts: stub sees `Authorization: Bearer <key>`; 30s cache; upstream error body stays in server log) |
| SSE chunk mapping | unproven | — |

## Decisions

- v1 auth is a static `CLIENT_TOKENS` list. The hashed-token file
  (`TOKEN_STORE_PATH`) sits behind the same auth check, later.
- Rate limits are in-memory and reset on restart. Fine at one instance.
- `/v1/models` proxies Together live with a short cache; model ids are checked
  against that list before an upstream call.

## Not started

Hashed token store, embeddings, images, per-user upstream keys, web dashboard.
The `example/` screenshots are reference only.

## Proof log

Append one line per run that changed a status: date, command, exit status.

- 2027-01-01 `npm run check` exit 0 — /healthz and config marked stub-proven.
- 2027-01-01 `NODE_ENV=production node src/index.ts` (no env) exit 1 — boot refusal confirmed.
- 2027-01-01 `node src/index.ts` :18097, 3 hosts → 200 `{"ok":true}` — health smoke.
- 2027-01-01 `npm run check` exit 0 — /v1/models, bearer auth and upstream client marked stub-proven.
- 2027-01-01 `node src/index.ts` :18094 + local stub upstream :18095 → 200/401/401/200/404.
- 2027-01-02 `npm run check` exit 0 — rate limit marked stub-proven.
- 2027-01-02 `node src/index.ts` :18094 rpm=1 + stub :18095 → tokenA 200→429 (retry-after 60), tokenB 200→429, healthz 200.
