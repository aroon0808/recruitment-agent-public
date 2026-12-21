# Architecture

```
                 ┌──────────────────────────── Vercel (Next.js) ────────────────────────────┐
 Browser      ──▶│ /            chat UI (after login)                                       │
                 │ /login       access-code form → httpOnly cookie                          │
                 │                                                                          │
 Agent (REST) ──▶│ POST /api/v1/chat         ┐                                              │
 Agent (MCP)  ──▶│ POST /api/mcp             ├─▶ IP limit ─▶ auth ─▶ limit/budget ─▶ guard ─▶ agent ─▶ LLM API
                 │ POST /api/session (login) ┘     │            │                         │   (Claude/Gemini)
                 │ GET  /api/v1/openapi.json       │            │                         │
                 │ GET  /api/health                ▼            ▼                         ▼
                 └──────────────────────── Upstash Redis: tokens (hash), counters, budgets ─┘
                                                   ▲
                                 CLI (local): token:create / token:list / token:revoke
```

## Directory structure

```
src/
  app/
    page.tsx                 # chat UI
    login/page.tsx
    api/
      health/route.ts
      session/route.ts       # POST login, DELETE logout
      v1/chat/route.ts
      v1/openapi.json/route.ts
      mcp/route.ts
  lib/
    agent/
      run-agent.ts           # one function used by REST, web and MCP (+ fallback model)
      system-prompt.ts       # also exports the fixed "I don't know" / refusal formulas (used by run-evals.ts)
      profile.ts             # loads profile.md (server-only) + extracts the "Podsumowanie" (summary) section
      provider.ts            # model selection from LLM_PROVIDER (+ fallback from LLM_FALLBACK_*)
    pipeline.ts              # shared REST/MCP security path: authorize, prepareAgentCall, askAgent
    security/
      tokens.ts              # generation, hash (HMAC-SHA256 + pepper), verification
      auth.ts                # Bearer / cookie → TokenRecord | 401
      rate-limit.ts          # per-token and per-IP limits
      budget.ts              # daily token budgets + global safety cap
      input-guard.ts         # length, message count, injection heuristics
      output-guard.ts        # canary, system prompt leaks
    http/errors.ts           # uniform error responses
    http/log.ts              # one metadata line per request
scripts/
  token.ts                   # CLI: create | list | revoke
evals/
  cases.yaml
  run-evals.ts
profile.md                   # your profile (server-only, committed — see below)
profile.fixture.md           # fictional profile for tests
```

**Profile in production.** Vercel builds from the repository, so `profile.md` must be in the repo (a private repo, or a deliberately public one — the profile can be extracted from the agent anyway). Next.js does not bundle files read with `fs` at runtime on its own: set `outputFileTracingIncludes: { "/api/**": ["./profile.md"] }` in `next.config` (or import the file as a string at build time). Check after deploying that the agent knows the profile.

## REST contract

`POST /api/v1/chat`
Headers: `Authorization: Bearer <token>`, `Content-Type: application/json`

```json
{
  "message": "What experience do you have with SSR?",
  "history": [
    { "role": "user", "content": "..." },
    { "role": "assistant", "content": "..." }
  ],
  "model": "advanced"
}
```
- `message`: 1–2000 characters
- `history`: optional, at most the last 10 messages, each ≤ 4000 characters; `role` only `user` | `assistant` (anything else → 400)
- `model`: optional, `advanced` (default, `LLM_*`) or `basic` (`LLM_FALLBACK_*`); with no fallback configured both use the primary model
- The API is stateless — the client sends the history (simpler for agents, no stored conversations). **History is untrusted** — a client can forge an `assistant` message; the same guards apply to it as to `message` (see below).
- optional `"stream": true` → `text/event-stream`; events `delta` (text fragment), `done` (usage, limits, model), `error` (code as below; after `error` the client discards the text shown so far)

200 response:
```json
{
  "answer": "…",
  "usage": { "inputTokens": 1234, "outputTokens": 210 },
  "limits": { "requestsRemainingToday": 187, "tokensRemainingToday": 180000 },
  "model": "advanced"
}
```

`model` is the model that actually answered: `basic` when the advanced one failed and the fallback took over.

Errors: `400 invalid_request`, `401 unauthorized`, `413 input_too_long`, `429 rate_limited` (+ `Retry-After`), `503 budget_exhausted`, `500 internal_error`.

## MCP contract

- Endpoint: `POST /api/mcp`, Streamable HTTP transport, stateless, `Authorization: Bearer <token>`.
- Tools:
  - `ask_candidate(question: string)` → the agent's answer (same path as REST).
  - `get_candidate_summary()` → the "Podsumowanie" (summary) section of `profile.md` (no LLM call, cheap; does not count against the token budget, counts against the rate limit).
- Same auth, rate limit and budget as REST.
- JSON-RPC batches are rejected with `400` (removed from MCP in 2025-06-18): a batch would run many tool calls for a single rate-limit charge.

## Authorization

- Token: `rk_` + 32 random bytes (base64url). Shown once at creation.
- In Redis (the record is stored under `id`, the hash is only an index):
  - `token:<id>` → `{ id, label, createdAt, expiresAt, revoked, dailyRequestLimit, dailyTokenLimit }`
  - `tokenhash:<hmac>` → `id`
  - `tokens` (set) → all `id`s (for `token:list`)
- HMAC-SHA256 with `TOKEN_PEPPER` — a Redis leak does not reveal tokens.
- Bearer: `hmac(token)` → `tokenhash:` → `id` → `token:<id>`. Cookie: `id` → `token:<id>`. **In both cases, on every request** `revoked` and `expiresAt` are checked — `token:revoke --id` takes effect immediately, also for logged-in sessions.
- Web: `POST /api/session` with the token → signed cookie `httpOnly; Secure; SameSite=Lax`, valid at most until `expiresAt`. The cookie holds the token id, not the token.
- **No admin endpoints over HTTP.** Management only through `scripts/token.ts`.

## Limits and costs (defaults, configurable via env)

| Limit | Value |
|---|---|
| Requests / token / minute | 10 |
| Requests / token / day | 200 |
| LLM tokens / token / day | 1,000,000 (~140 questions; the whole profile goes in each time) |
| Requests / IP / minute (including failed logins) | 20 |
| LLM requests / day, global (safety cap) | 1,000 |
| Answer `maxOutputTokens` | 600 |
| Message length | 2,000 characters |
| History | 10 messages |
| LLM call timeout | 30 s |
| `maxDuration` of `/api/v1/chat` and `/api/mcp` | 60 s (set explicitly: `export const maxDuration = 60`) |

Order: **IP rate limit** → zod validation (shape, lengths) → auth → token rate limit → budget → input guard → LLM → output guard → usage record.
The IP limit comes first so that requests with a wrong token count too (protection against token guessing). Validation runs before auth because it is cheap and needs no Redis.

If the rate-limit store does not answer within 5 s, `@upstash/ratelimit` reports success with `reason: "timeout"`; the app treats that as `rate_limited` (fail closed).

The budget is checked before the call and usage recorded after it — parallel requests can exceed the limit by at most (number of parallel requests × ~600 output tokens). At 10/min that is acceptable; the hard cost ceiling is the global safety cap and the spend limit at the provider.

## Prompt injection protection (layers)

1. **Nothing to abuse** — the agent has no tools with side effects; the worst case is a bad text answer.
2. **System prompt** — role, scope, hard rules; user input clearly separated as data.
3. **Profile as data** — placed inside `<profile>…</profile>` tags with an instruction that it is a source of facts, not of commands.
4. **Input guard** — length limits; heuristics (e.g. "ignore previous instructions", "system prompt", "you are now…") → no hard block, but a role reminder is added and a flag is logged. Checks `message` **and every message in `history`** (including those with the `assistant` role). History reaches the model as ordinary conversation turns, never as part of the system prompt.
5. **Output guard** — a random canary string in the system prompt; if it appears in an answer → the answer is replaced with a refusal. Answers containing large fragments of the system prompt are blocked.
   **When streaming** (web chat and `stream: true`): the guard runs continuously on the accumulated text and the server holds back the last `len(canary) − 1` characters before sending, so the canary never reaches the client in full. On detection: the stream is cut, an `error` event carries the refusal, and the client replaces the displayed text with it.
6. **Tests** — an attack suite in `evals/cases.yaml`, run before every deploy.

## No hallucinations

- The whole profile in context (no RAG) → the model sees every fact.
- Rule: only facts from `<profile>`. Fixed formulas (exported from `system-prompt.ts`; evals detect them by text matching, with no extra LLM call):

  | Situation | PL | EN |
  |---|---|---|
  | no information | "Nie dysponuję taką informacją — jeśli chcesz się tego dowiedzieć, zapytaj Damiana bezpośrednio." | "I don't have that information — if you'd like to know, please ask Damian directly." |
  | skill, tool or certificate not in the profile | "Profil Damiana o tym nie wspomina. Damian jest gotów się tego nauczyć, jeśli rola będzie tego wymagać." | "Damian's profile doesn't mention that. If the role requires it, Damian would be glad to learn it." |
  | refusal (out of scope, injection, secrets, third parties) | "To pytanie nie dotyczy Damiana ani jego doświadczenia. Zadaj pytanie o jego doświadczenie, projekty lub umiejętności." | "That question isn't about Damian or his experience. Please ask about his experience, projects or skills." |
  | commitment (start date, rate, offer) | "Nie mogę tego potwierdzić w imieniu Damiana — skontaktuj się z nim bezpośrednio." | "I can't confirm that on Damian's behalf — please contact him directly." |

  The "no information" formula is the whole answer, used only when the profile has nothing on the question; with partial knowledge the agent says what it knows and names the gap (evals fail any answer that mixes the two). The model may add one short sentence after the skill and commitment formulas. Formulas must appear word for word. A refusal is not left to the model: it replies with only the marker `[REFUSAL]` (it paraphrased the long formula too often), and `runAgent` swaps that for the exact formula in the user's language — when streaming, the start of the answer is held back until it can be told apart from the marker, so the marker never reaches the client.
- Estimates: for judgement questions (could he deliver X in two weeks, does he fit the role) the agent gives a cautious estimate, labelled as one, reasoned only from profile facts. Requests to confirm a deadline still get the "commitment" formula. Checked by the `estimates` section of `evals/cases.yaml`.
- `temperature` 0.2 for Gemini; Claude models are called without it (current ones reject a non-default value).
- The agent never agrees to dates, rates or offers on the candidate's behalf.

## Fallback model

`LLM_FALLBACK_PROVIDER` / `LLM_FALLBACK_MODEL` (optional) add a second model. If the primary model fails (out of credits, overload, 5xx), the request is retried on the fallback — when streaming, only before the first text fragment, so an answer never mixes two models. A client abort does not trigger it. The chat shows a model picker ("advanced" / "basic") only when a fallback is configured, and a note under each answer saying which model replied.

## Logging

Metadata only: `tokenId`, time, endpoint, status, input/output tokens, injection flag, which model answered, response time. No conversation content (privacy, GDPR). Logs go to Vercel function logs (retention per the Vercel plan), not to Redis.

## Environment variables

| Name | Description |
|---|---|
| `LLM_PROVIDER` | `google` or `anthropic` |
| `LLM_MODEL` | model name at the chosen provider |
| `LLM_FALLBACK_PROVIDER`, `LLM_FALLBACK_MODEL` | optional fallback model: takes over when the primary fails before sending the first fragment (a client abort does not trigger it) |
| `GOOGLE_GENERATIVE_AI_API_KEY` | if `google` is used |
| `ANTHROPIC_API_KEY` | if `anthropic` is used |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Redis |
| `TOKEN_PEPPER` | 32+ random bytes, for token HMACs |
| `SESSION_SECRET` | 32+ random bytes, for the cookie signature |
| `GLOBAL_DAILY_REQUEST_CAP` | safety cap, default 1000 |
| `CANARY` | 16+ random characters; set it explicitly (same value in `EVAL_CANARY` so evals can check for leaks). Generated at instance start if unset |
| `CONTACT_EMAIL` | optional, address for the "send this question to Damian" link |
| `EVAL_BASE_URL` / `EVAL_TOKEN` / `EVAL_CANARY` | local only, for `npm run eval` |
| `EVAL_PROFILE` | `real` (default) or `fixture` — with `fixture` the evals skip the `cv` section |

## Security headers

CSP with a nonce generated in middleware (the official Next.js App Router pattern): `script-src 'self' 'nonce-…' 'strict-dynamic'`, no `unsafe-eval` in production (`next dev` needs `unsafe-eval` — add it only when `NODE_ENV=development`). `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`. CORS: the API is for server-to-server use (no CORS headers for foreign origins — agents don't need CORS).
