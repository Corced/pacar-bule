# STATUS

Every row below is `unproven` except where noted.

## Routes

| Route | Status | Evidence |
|---|---|---|
| GET /healthz | stub-proven | `npm run check` exit 0 (test/health.test.ts); live boot on :18097 → 200 `{"ok":true}` from 127.0.0.1, localhost, [::1] |
| GET /v1/models | stub-proven | `npm run check` exit 0 (test/models.test.ts); live boot :18099 with token → 200, the 5 models the chat app serves |
| POST /v1/chat/completions (non-stream) | live-confirmed | `node live-check.mjs` against :18099 + real signed-in profile → 200 `{"object":"chat.completion", "content":"RELAY_LIVE_OK", "model":"zai-org/GLM-5.3"}` (2027-01-02) |
| POST /v1/chat/completions (SSE) | live-confirmed | `node live-stream.mjs` → `200 text/event-stream`, 8 `data:` chunks, ends `data: [DONE]`, joined content `STREAM_LIVE_OK` (2027-01-02) |
| POST /v1/completions (non-stream) | unproven | — |

## Infrastructure

| Piece | Status | Evidence |
|---|---|---|
| env validation + boot refusal (empty CLIENT_TOKENS in production) | stub-proven | `npm run check` exit 0 (test/config.test.ts); `NODE_ENV=production node src/index.ts` with no env → exit 1, both problems listed |
| Bearer auth (timing-safe compare) | stub-proven | `npm run check` exit 0 (test/auth.test.ts: sha256 + timingSafeEqual over every candidate, no early exit, 12-char hash identity); live :18099 → 401 on missing and wrong token |
| in-memory per-token rate limit (RPM, TPM) | stub-proven | `npm run check` exit 0 (test/limits.test.ts: fixed 60s window, per identity, 429 + retry-after, tpm charge); live boot :18094 rpm=1: tokenA 200 then 429 retry-after 60, tokenB 200 then 429, healthz 200 always |
| chat session bridge (Chrome profile + CDP) | live-confirmed | `node --experimental-strip-types src/index.ts` :18099 with `CHAT_PROFILE_DIR` = the signed-in profile → non-stream and stream calls 200 through the real chat app (2027-01-02) |
| donated pool (round-robin, retire, failover) | unproven | `npm run check` exit 0 — pool unit tests; live two-donor run :9480/:9481 → 6×200, 3 per donor; kill :9480 → retired, calls continued on :9481; then account throttled (empty 404) so a full live cycle was not seen |
| SSE chunk mapping | live-confirmed | `node live-stream.mjs` → OpenAI `data:` chunks + `[DONE]` from the app's bare newline-JSON (2027-01-02) |

## Upstream (measured 2027-01-02, not assumed)

The upstream is the signed-in consumer chat app, not an API key. What a relay
call must look like, captured from a real signed-in browser:

- `POST {CHAT_ORIGIN}/api/chat-completion`, `content-type: text/plain;charset=UTF-8`,
  plus `x-path: /api/chat-completion` and `x-method: post`.
- Body: `{modelId, temperature, topP, messages, stream: true, options:{task:"chat"}}`.
  `stream:false` → 404. Dropping `options.task` → 500.
- `modelId` is a UUID, not a model name. The name comes back in each chunk's
  `model` field. Mapping lives in `src/translate.ts`; there is no list endpoint,
  so `/v1/models` serves that same registry.
- `messages[0]` must be the app's own 3358-char system preamble (`src/preamble.ts`).
  A prefix of ≥ ~2730 chars passes, text appended after it is fine, anything
  shorter or any suffix-only slice → 404. A caller's system prompt is appended.
- The response is bare newline-delimited JSON chunks (`object:"chat.completion.chunk"`),
  no `data:` prefix and no `[DONE]`. `src/translate.ts` re-frames one line at a time.
- `x-is-human` is injected by the page's patched `window.fetch` (BotID). We never
  set it; the browser adds it. A faked header → 500/404, an absent one is fine.
- Clerk's `__session` cookie is a 60s JWT that the page re-mints silently before
  expiry (`POST /v1/client/sessions/<id>/tokens`). The browser must stay open.

### The profile is the credential

The session only works inside the browser profile it was logged in to. Replaying
a copied cookie jar into a fresh profile shows "signed in" and refreshes tokens,
but every `POST /api/chat-completion` is 404 — BotID state does not transfer.
A directory copy of the signed-in profile works after a restart (headed, same
binary). So `CHAT_PROFILE_DIR` is the credential: whoever holds it is logged in
as the donor, and losing it logs the donor out.

## Decisions

- v1 auth is a static `CLIENT_TOKENS` list. The hashed-token file
  (`TOKEN_STORE_PATH`) sits behind the same auth check, later.
- Rate limits are in-memory and reset on restart. Fine at one instance.
- There is no API key and no upstream list call; the chat app does not expose
  one. Model ids are checked against the registry in `src/translate.ts`.
- One browser per donor profile, calls serialized per donor's own queue; the
  pool round-robins across live donors and retires one on 401/403/429 or when
  its CDP socket stops answering.
- A donor that starts refusing `POST /api/chat-completion` with an empty Vercel
  404 is throttled: a fresh copy of the same profile stays refused. The pool
  drops it, but one account cannot be more than one donor.

## Not started

Hashed token store, embeddings, images, `/v1/completions`, web dashboard. The
`example/` screenshots are reference only.

## Proof log

Append one line per run that changed a status: date, command, exit status.

- 2027-01-01 `npm run check` exit 0 — /healthz and config marked stub-proven.
- 2027-01-01 `NODE_ENV=production node src/index.ts` (no env) exit 1 — boot refusal confirmed.
- 2027-01-01 `node src/index.ts` :18097, 3 hosts → 200 `{"ok":true}` — health smoke.
- 2027-01-01 `npm run check` exit 0 — /v1/models, bearer auth and upstream client marked stub-proven.
- 2027-01-01 `node src/index.ts` :18094 + local stub upstream :18095 → 200/401/401/200/404.
- 2027-01-02 `npm run check` exit 0 — rate limit marked stub-proven.
- 2027-01-02 `node src/index.ts` :18094 rpm=1 + stub :18095 → tokenA 200→429 (retry-after 60), tokenB 200→429, healthz 200.
- 2027-01-02 `npm run check` exit 0, 36/36 tests — chat route against a stub bridge marked stub-proven.
- 2027-01-02 `node src/index.ts` :18099 + signed-in profile, `node live-check.mjs` → non-stream 200 `RELAY_LIVE_OK`; `node live-stream.mjs` → SSE 200, 8 chunks, `[DONE]`, `STREAM_LIVE_OK` — both chat rows live-confirmed.
- 2027-01-02 `npm run check` exit 0, 44/44 tests — pool round-robin, retire, 404 failover covered.
- 2027-01-02 `node src/index.ts` :18099, two donor copies on :9480/:9481 → 6 calls 200, 3 requests per donor; killed :9480 → retired on CDP timeout, next calls answered by :9481; the shared account then answered empty 404 (throttled) — pool row left `unproven` for a second real donor.
