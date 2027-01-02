# SKIPPED

Deliberate deferrals, so they don't rot into "later means never". Each entry
says why it was skipped and what would make it worth adding. Nothing here is a
bug; ordinary work in progress lives in `STATUS.md`.

## Next, in order

1. `POST /v1/completions`, non-stream — prompt-style body onto the same chat path.
2. Donated profile pool — `CHAT_PROFILE_DIR` as a list, round-robin, drop a
   profile on 401/429 and retry on the next. This is what "donated pools" means
   in practice; one profile works today and is serialized.
3. Per-caller usage accounting — the rate limiter charges a token estimate;
   nothing reports real spend.

## Deferred

### Tooling and pipeline
- **CI workflow** — none. Add a GitHub Actions job running `npm run check` when
  a broken commit actually costs something.
- **eslint / prettier / formatter** — none. `tsc --noEmit` plus `node --test`
  is the gate. Add a linter when more than one person edits the same files.
- **Coverage, benchmarks, load tests** — none. Prove the routes first.
- **Build step / bundler** — none by design: Node 24 strips types at run time,
  `node src/index.ts` is the whole story. Revisit only if start time hurts.
- **Release/versioning, changelog** — none. Single-service repo.
- **LICENSE** — none. Decide before the repo goes public.

### Git and GitHub
- **Commit signing** — no key configured, so commits are unsigned. The repo
  ruleset on `main` ("don't-fuck-it-up") requires verified signatures, a PR and
  one approving review, so direct pushes to `main` are rejected. Workarounds:
  configure a GPG or SSH signing key and register it on GitHub, or merge PRs in
  the web UI (that merge is signed by GitHub).
- **`gh` CLI auth** — the stored token is invalid, so `gh pr create` fails with
  HTTP 401. `gh auth login -h github.com` fixes it.
- **`example/` screenshots** — gitignored, not committed. Reference images from
  another service; keep them local until there is a real UI.
- **Conventional commits, branch protection extras, CODEOWNERS** — none.

### Server and config
- **Logger module** — `console.log` / `console.error` only. Add a `log()` with
  an identity prefix helper when a route first has an identity worth logging;
  it must print a 6-char identity prefix, never a token.
- **`.env` loading** — done, not skipped: `--env-file-if-exists=.env` in both
  `dev` and `start`. A missing `.env` is tolerated on a fresh checkout.
- **HEAD on `/v1/models`** — folded into GET only. Trivial to add.
- **Model id validation** — `STATUS.md` says ids are checked against the
  `/v1/models` list before an upstream call. Not written yet; it lands with the
  chat route, which is the first route that takes a model id.
- **Upstream base URL trailing-slash / path join** — trimmed with a regex. Fine
  for the one base we use.

### Auth and multi-user
- **Hashed token store (`TOKEN_STORE_PATH`)** — parsed by config, unused. v1
  auth is the static `CLIENT_TOKENS` list. Add when issuable tokens matter.
- **Token rotation / revocation** — restart the server with a new list.
- **Per-user upstream keys** — out of v1. One shared Together key by design.
- **Rate limit persistence** — in-memory, resets on restart. Fine at one
  instance; move to a shared store if the relay ever runs more than one.

### Out of v1 scope
- `/v1/embeddings`, `/v1/images`, accounts, dashboards, the web UI in
  `example/`. A request gets "not in v1 — say the word and I'll add it".

### Tests
- **Fake upstream covers `/models` only** — chat and completions need their own
  stub responses and SSE event shapes, added with those routes.
- **No end-to-end test against real Together** — `live-confirmed` requires a
  real key and a real call; nothing here is `live-confirmed` yet.
- **No test for `src/index.ts` boot loop** — the boot refusal was proven by
  running it (`STATUS.md` proof log), not by a test.
