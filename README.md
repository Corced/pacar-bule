# TOGETHER2API

An OpenAI-compatible relay in front of TogetherAI. Clients point at this server
with an issued token; the server holds the single Together key.

Multi-user by design: several callers, one upstream account, per-caller limits.

## Endpoints (v1)

| Method | Path | Notes |
|--------|------|-------|
| GET | `/healthz` | no auth, `{"ok":true}` |
| GET | `/v1/models` | auth; Together's list, briefly cached |
| POST | `/v1/chat/completions` | auth; SSE streaming and non-stream |
| POST | `/v1/completions` | auth; non-stream only |

`Authorization: Bearer <token>` on everything except `/healthz`.

## Run

```sh
cp .env.example .env      # fill TOGETHER_API_KEY and CLIENT_TOKENS
npm install
npm run check
npm run dev
```

```sh
curl -s localhost:8080/healthz
curl -s localhost:8080/v1/chat/completions \
  -H "Authorization: Bearer $CLIENT_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"model":"<id from /v1/models>","messages":[{"role":"user","content":"hi"}]}'
```

## Where things live

- `STATUS.md` — what actually works, in the four proof words. Start here.
- `SKIPPED.md` — what was deliberately left out and what would make it worth adding.
- `AGENTS.md` — the rules for changing this repo.
- `.env.example` — every env var, by name and shape. No values.

## Not in v1

The hashed token store (static `CLIENT_TOKENS` only for now), embeddings and
images, per-user upstream keys, a dashboard. See the scope section of
`AGENTS.md`.

