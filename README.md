# Damian — jego agent AI

An AI assistant that represents Damian (frontend developer) and answers questions about his CV, experience, projects, skills and limitations. It answers **only** from the candidate's profile; when the profile doesn't say, it says it doesn't know.

Three ways in, one security path:

- **Web chat** — `/login` (access code) → `/` (streamed answers),
- **REST API** — `POST /api/v1/chat`, contract at `GET /api/v1/openapi.json`,
- **MCP** — `POST /api/mcp` (Streamable HTTP), tools `ask_candidate`, `get_candidate_summary`.

> **Public snapshot.** This is a copy of the private working repository, without the candidate's real `profile.md` (personal data; it lives only on the server). To run it yourself, copy `profile.template.md` or `profile.fixture.md` (a fictional profile) to `profile.md`.

Everything requires an access token issued by the candidate. It is **not** an LLM provider key — it is a separate token with an expiry date and limits, and it can be revoked at any time.

## Architecture

```
                 ┌─────────────────────────────── Vercel (Next.js) ───────────────────────────────┐
 Browser      ──▶│ /login  → POST /api/session ──▶ signed httpOnly cookie (token id)              │
                 │ /       chat with streaming (SSE) ───┐                                         │
 Agent (REST) ──▶│ POST /api/v1/chat ───────────────────┤                                         │
 Agent (MCP)  ──▶│ POST /api/mcp ───────────────────────┤                                         │
                 │                                      ▼                                         │
                 │   IP limit ─▶ validation ─▶ auth ─▶ token limit ─▶ budget ─▶ input guard       │
                 │        ─▶ agent (whole profile in context) ─▶ output guard ─▶ usage record ────┼──▶ LLM API
                 │                                                                                │   (Claude / Gemini)
                 │ GET /api/v1/openapi.json, GET /api/health  (public, no data)                   │
                 └──────────────────────┬─────────────────────────────────────────────────────────┘
                                        ▼
                   Upstash Redis: tokens (HMAC only), rate-limit counters, budgets
                                        ▲
                   CLI (local): npm run token:create / token:list / token:revoke
```

| Module | Role |
|---|---|
| `src/lib/agent/` | `runAgent` (one function for web/REST/MCP), system prompt and fixed formulas, profile loading, provider and fallback model selection |
| `src/lib/pipeline.ts` | shared REST and MCP security path: `authorize`, `prepareAgentCall`, `askAgent` |
| `src/lib/security/` | tokens (HMAC), auth (Bearer / cookie), rate limits, budgets, input/output guard |
| `src/proxy.ts` | CSP with a nonce for pages, redirect to `/login` without a session |
| `scripts/token.ts` | the only place tokens are administered (CLI) |
| `evals/` | agent test cases (`cases.yaml`) and the `npm run eval` runner |

## Running locally

Requirements: Node.js 24+, an Upstash Redis database (free plan), a Claude or Gemini API key.

```bash
npm install
cp .env.example .env.local   # fill in the values (table below)
npm run dev                  # http://localhost:3000
npm run token:create -- --label "local" --days 1
```

Paste the token from the last command on `/login` or send it as `Authorization: Bearer …`.

| Command | What it does |
|---|---|
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript (with Next.js route types) |
| `npm test` | unit tests (vitest, no network or LLM; fictional profile from `profile.fixture.md`) |
| `npm run eval` | cases from `evals/cases.yaml` against a running API |
| `npm run build` | production build |

## Environment variables

| Name | Required | Description |
|---|---|---|
| `LLM_PROVIDER` | yes | `google` or `anthropic` |
| `LLM_MODEL` | yes | model name at the chosen provider (the "advanced" model in the chat) |
| `LLM_FALLBACK_PROVIDER`, `LLM_FALLBACK_MODEL` | no | fallback model (the "basic" one in the chat): answers when the primary fails (e.g. out of credits) and can be picked in the chat; needs its provider's key too |
| `GOOGLE_GENERATIVE_AI_API_KEY` / `ANTHROPIC_API_KEY` | yes (for each provider used) | provider key — server side only |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | yes | Redis |
| `TOKEN_PEPPER` | yes | ≥ 32 random characters, HMAC secret for tokens |
| `SESSION_SECRET` | yes | ≥ 32 random characters, session cookie signature |
| `CANARY` | recommended | random string placed in the system prompt; generated at instance start if unset |
| `CONTACT_EMAIL` | no | address for the "send this question to Damian" link shown to logged-in users |
| `GLOBAL_DAILY_REQUEST_CAP` | no | global daily cap on LLM calls (default 1000) |
| `RATE_LIMIT_IP_PER_MINUTE` | no | default 20 |
| `RATE_LIMIT_TOKEN_PER_MINUTE` | no | default 10 |
| `EVAL_BASE_URL`, `EVAL_TOKEN`, `EVAL_CANARY`, `EVAL_PROFILE` | evals only | API address, token, the server's `CANARY` value, `real`/`fixture` |

Secrets live only in environment variables (Vercel / `.env.local`, which is in `.gitignore`). There are no `NEXT_PUBLIC_*` variables.

## REST API

```bash
curl -s -X POST https://<domain>/api/v1/chat \
  -H "Authorization: Bearer $RK_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"message": "What experience does Damian have with SSR?"}'
```

```json
{
  "answer": "…",
  "usage": { "inputTokens": 1234, "outputTokens": 210 },
  "limits": { "requestsRemainingToday": 187, "tokensRemainingToday": 180000 },
  "model": "advanced"
}
```

- `message`: 1–2000 characters; `history` (optional): up to 10 messages `{role: "user"|"assistant", content ≤ 4000}` — the API is stateless, the client sends the history.
- `model` (optional): `"advanced"` (default) or `"basic"`; the response says which model actually answered (`basic` when the advanced one failed).
- `"stream": true` → `text/event-stream`: `delta {text}` events, then `done {usage, limits, model}` or `error {error:{code,message}}` (after `error`, discard the text received so far).
- Errors: `{ "error": { "code", "message" } }` — `400 invalid_request`, `401 unauthorized`, `413 input_too_long`, `429 rate_limited` (+ `Retry-After`), `503 budget_exhausted`, `500 internal_error`.
- Limits: 10 requests/minute per token, 20/minute per IP, 200/day per token — on `429` wait `Retry-After` seconds (details: [Limits and costs](#limits-and-costs)).
- Full contract: `GET /api/v1/openapi.json` (OpenAPI 3.1).

## MCP

`POST /api/mcp`, Streamable HTTP transport, stateless (no session), JSON responses, header `Authorization: Bearer <token>`. JSON-RPC batches are rejected (`400`), as in MCP 2025-06-18.

| Tool | What it does | Cost |
|---|---|---|
| `ask_candidate(question)` | the agent's answer — same path as REST (limits, budget, guards) | request limit + token budget |
| `get_candidate_summary()` | the profile's summary section, no LLM | request limit only |

Only tool calls (`tools/call`) use the token's request limit; `initialize` and `tools/list` count against the IP limit.

**MCP Inspector:** `npx @modelcontextprotocol/inspector` → Transport *Streamable HTTP*, URL `https://<domain>/api/mcp`, under *Authentication* the header `Authorization: Bearer rk_…` → *Connect* → *Tools* → *List Tools*.

**Claude Code:**

```bash
claude mcp add --transport http damian-recruitment https://<domain>/api/mcp \
  --header "Authorization: Bearer rk_..."
```

**Clients configured with JSON** (`.mcp.json`, Cursor, etc.):

```json
{
  "mcpServers": {
    "damian-recruitment": {
      "type": "http",
      "url": "https://<domain>/api/mcp",
      "headers": { "Authorization": "Bearer rk_..." }
    }
  }
}
```

**curl** (without an MCP client):

```bash
curl -s https://<domain>/api/mcp \
  -H "Authorization: Bearer $RK_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_candidate_summary","arguments":{}}}'
```

## Token management

CLI script only — **there are no administrative HTTP endpoints**. The script reads `.env.local` (point it at the production Redis to issue a token for production).

```bash
npm run token:create -- --label "recruiter-company-x" --days 14 [--requests-per-day 200] [--tokens-per-day 1000000]
npm run token:list                  # id, label, expiry, revoked — never the tokens themselves
npm run token:revoke -- --id <id>   # takes effect immediately, also for logged-in browser sessions
```

- Token: `rk_` + 32 random bytes (base64url), shown **once**.
- In Redis: `token:<id>` (record with limits and expiry), `tokenhash:<HMAC-SHA256(TOKEN_PEPPER, token)>` → id, set `tokens`. A Redis leak does not reveal tokens.
- The record is read on every request (Bearer and cookie), so `revoke` and expiry apply immediately.
- Hand the token over with a one-time link (e.g. Bitwarden Send), not as plain text in an email.

## Limits and costs

| Limit | Default | When exceeded |
|---|---|---|
| Requests / IP / minute (including failed logins and bad tokens) | 20 | `429` + `Retry-After` |
| Requests / token / minute | 10 | `429` + `Retry-After` |
| Requests / token / day | 200 (per token, set by the CLI) | `429` + `Retry-After` |
| LLM tokens / token / day | 1,000,000 (per token, set by the CLI) | `503 budget_exhausted` |
| LLM calls / day, global | 1,000 | `503 budget_exhausted` |
| Model answer | 600 tokens, 30 s timeout, `temperature` 0.2 (Gemini only; Claude rejects it) | — |
| Message / history | 2,000 characters / 10 messages × 4,000 | `413 input_too_long` |

The IP limit is checked first, before auth, so token guessing counts too. If the rate-limit store times out, requests are refused (`429`), not let through. The hard cost ceiling is the global cap plus the spend limit set at the LLM provider.

## Security

- **Authorization** on every endpoint except `GET /api/health` and `GET /api/v1/openapi.json`; secrets compared in constant time; session cookie `httpOnly; Secure; SameSite=Lax`, holding the token id (not the token) and an HMAC signature.
- **Prompt injection** (layers): the agent has no tools with side effects; the profile goes in as data inside `<profile>`; client history is treated as untrusted and never enters the system prompt; *input guard* (PL/EN heuristics on the message and the whole history → role reminder + log flag); *output guard* (the canary and whole sentences of the system prompt rules → answer replaced with a refusal; when streaming, the tail of the text is held back so the canary never reaches the client); an attack suite in `evals/cases.yaml`.
- **No hallucinations**: the whole profile in context, fixed PL/EN formulas for "I don't know", refusals and commitments (start date, rate, offer), checked by evals with text matching.
- **Headers**: CSP with a nonce generated in `proxy.ts` (`script-src 'self' 'nonce-…' 'strict-dynamic'`, no `unsafe-eval` in production, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, no `X-Powered-By`. No CORS headers — the API is for server-to-server clients.
- **Errors** return only a code and a generic message, never a stack trace.
- **Privacy**: conversation content is not stored on the server (the web chat keeps it in the tab's `sessionStorage` so a refresh doesn't wipe it; closing the tab or logging out clears it); logs are one metadata line per request (token id, endpoint, status, time, token counts, injection flag, which model answered). The profile holds only what recruitment needs — treat everything in it as public.

## Technical decisions

- **Whole profile in context instead of RAG.** With a single CV, vector search adds complexity and the risk of missing a fact; full context gives predictable, easy-to-test answers.
- **Tokens issued by a CLI instead of an admin panel.** No attack surface for admin functions; Redis holds only HMACs, so even a leak gives no access.
- **REST + MCP on one security path** (`src/lib/pipeline.ts`) — an extra channel cannot bypass limits or guards.
- **Fixed formulas instead of LLM-as-judge in evals.** Literal "I don't know" / refusal phrases can be checked deterministically, cheaply and without a second model.
- **Pages rendered dynamically.** A CSP nonce needs per-request rendering, so `cacheComponents` (prerendering) is off; with two simple pages the cost is negligible.
- **LLM provider chosen by a variable** (`LLM_PROVIDER`) through the Vercel AI SDK — the agent code does not depend on the provider. An optional fallback model takes over when the primary fails, before the first streamed fragment, so an answer never mixes two models.

## Limitations

- Input guard heuristics may flag an innocent question (effect: only a role reminder); the output guard won't catch a paraphrase or translation of the rules.
- An interrupted stream records no token usage (no data) — cost is bounded by request limits and the global cap.
- The budget is checked before the call and usage recorded after it — parallel requests may slightly exceed the daily token limit.
- The client IP comes from headers set by Vercel; outside Vercel they can be spoofed (the token limit works independently).
