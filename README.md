# TOGETHER2API

An OpenAI-compatible relay in front of Together Chat (`chat.together.ai`).
Clients point at this server with an issued token; the server drives one
signed-in browser session upstream.

Multi-user by design: several callers, one donated session, per-caller limits.

## Endpoints (v1)

| Method | Path | Notes |
|--------|------|-------|
| GET | `/healthz` | no auth, `{"ok":true}` |
| GET | `/v1/models` | auth; the models the chat app serves |
| POST | `/v1/chat/completions` | auth; SSE streaming and non-stream |
| POST | `/v1/completions` | auth; not built yet |

`Authorization: Bearer <token>` on everything except `/healthz`.

## Run

The upstream needs a logged-in browser, so the credential is a Chrome profile
directory, not a key. Sign in at `https://chat.together.ai` in a browser, close
it fully, copy that user-data dir somewhere off-repo, and point
`CHAT_PROFILE_DIR` at the copy. Whoever holds that dir is logged in as that
account — treat it like a password.

Several donors: give `CHAT_PROFILE_DIR` a comma-separated list. Each donor opens
its own browser on `CHAT_CDP_PORT + index`, calls round-robin across live
donors, and a donor whose upstream answers 401/403/429 is retired for the rest of
the run.

```sh
cp .env.example .env      # fill CHAT_PROFILE_DIR and CLIENT_TOKENS
npm install
npm run check
npm run dev               # launches one Chrome per donor and drives them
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

