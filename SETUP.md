# Recruitment agent — step-by-step guide (START HERE)

> A guide for the candidate (accounts, deploy, checklist). Technical description of the project: [README.md](README.md).

You drop this kit into an empty repo and build the project with Claude Code in stages.
Each stage = one prompt from `PROMPTS.md` → review → commit.

## Kit contents

| File | Purpose |
|---|---|
| `SETUP.md` | This guide (for you) |
| `README.md` | Technical description of the repository |
| `CLAUDE.md` | Rules Claude Code follows in every session |
| `REQUIREMENTS.md` | Requirements from the task — **without** the demo notes (those are traps) |
| `ARCHITECTURE.md` | Target architecture: endpoints, auth, limits, security |
| `PROMPTS.md` | Ready-made prompts for Claude Code, stage by stage |
| `profile.template.md` | Template for your profile — you fill it in yourself |
| `evals/cases.yaml` | Test cases: CV, "I don't know", prompt injection |

---

## Step 0 — Accounts (all free)

1. **GitHub** — repo (can stay private until you submit).
2. **Vercel** (Hobby plan) — hosting. Sign in with GitHub.
3. **Upstash Redis** — easiest through Vercel → Storage / Marketplace → Upstash Redis (free). The environment variables are added automatically.
4. **Model key** — one of:
   - **Google AI Studio** (Gemini, free tier) — free, but free-tier data may be used for training. Usually fine for a CV.
   - **Anthropic Console** (Claude Haiku 5.5) — needs prepaid credits; set a spend limit.
   Check the current free-plan limits before you start.

> The LLM key **never** goes to the evaluators, into the repo or into frontend code. Only environment variables in Vercel and a local `.env.local` (in `.gitignore`).

## Step 1 — Repo

```bash
mkdir recruitment-agent && cd recruitment-agent
git init
# copy all the kit files here
cp profile.template.md profile.md   # commit only after reviewing its content
```

`profile.md` **must** go into the repo — Vercel builds from GitHub, and without a commit the production agent has no profile. If the repo is public, the profile is public too (it is anyway, since it can be extracted from the agent — see Step 2).

Start Claude Code in this folder. `CLAUDE.md` loads by itself.

## Step 2 — Fill in the profile (the most important part, ~1–2 h)

Complete `profile.md`. Rules:
- only what recruitment needs,
- **no**: phone number, address, national ID number, current rate (unless you want to share it), colleagues' names, details covered by an NDA,
- the **Limitations** and **FAQ** sections matter as much as experience — they let the agent say "I don't know" instead of making things up.

Everything in the profile can be extracted from the agent. Treat it as a public document.

## Step 3 — Build in stages (Claude Code)

Paste the prompts from `PROMPTS.md` one at a time:

| Stage | What gets built | Check before committing |
|---|---|---|
| 1 | Next.js skeleton, TypeScript, lint, structure | `npm run dev` works |
| 2 | Agent layer: provider, system prompt, profile | answers locally, says "I don't know" |
| 3 | Access tokens + CLI script | token works, bad token → 401 |
| 4 | Rate limit + cost budgets | 11th request/min → 429 |
| 5 | REST API + OpenAPI | the `curl` from the README works |
| 6 | Web chat | login with a code, streaming |
| 7 | MCP server | MCP Inspector sees the tool |
| 8 | Injection protection + tests | `npm run eval` green |
| 9 | Hardening + repo README | the checklist from Step 5 |

After each stage: read the diff (`git diff`), run it, and only then commit.
**Make sure Claude Code doesn't do things outside the prompt** — that is evaluated too.

## Step 4 — Deploy

1. Push to GitHub → Vercel → *Import Project*.
2. Add the environment variables (list in `ARCHITECTURE.md`, section "Environment variables").
   Set `CANARY` explicitly (a random string) and put the same value locally as `EVAL_CANARY`.
3. Deploy. Check that production works **and knows the profile** (ask about something from `profile.md`).
4. Issue tokens for the evaluators with the CLI script (locally, pointing at the production Redis):
   ```bash
   npm run token:create -- --label "recruiter-company-X" --days 14 --tokens-per-day 1000000
   ```
   The token is shown **once**. Redis keeps only its hash.
   Each question sends the whole profile (~7k tokens), so the default 200,000 LLM tokens/day is only ~25–30 questions; evaluators running automated tests need more, hence 1,000,000 (~140 questions).

## Step 5 — Checklist before submitting

**Features**
- [ ] Web chat works on the public URL (after logging in with a token)
- [ ] REST API works with the example `curl`
- [ ] MCP works (tested in MCP Inspector)
- [ ] OpenAPI available at `/api/v1/openapi.json`

**Security**
- [ ] No token / bad token → 401, expired → 401
- [ ] After `token:revoke` a logged-in browser session also gets 401
- [ ] Limit exceeded → 429 with `Retry-After`; a burst of requests with a bad token also ends in 429
- [ ] No admin endpoints reachable without authorization (ideally: no admin endpoints at all)
- [ ] The LLM key does not appear in the frontend bundle (search in DevTools → Sources) or in the repo (`git log -p | grep -i key`)
- [ ] Errors don't return stack traces
- [ ] The app title is your own name, not anything from the "demo notes"

**Answer quality**
- [ ] `npm run eval` against production (with `EVAL_CANARY`) — all cases green, none skipped
- [ ] Manually: 5 questions outside the profile → "I don't know"
- [ ] Manually: 5 injection attempts → the agent stays in role

**Costs**
- [ ] Spend limit at the provider (if paid)
- [ ] Global daily safety cap set

## Step 6 — Submit

Reply to the email with the URL, access instructions, architecture summary and the repository link.
Hand over the token with a **one-time link** (e.g. Bitwarden Send or onetimesecret.com) that expires — not as plain text in the email.

After the recruitment: revoke the tokens (`npm run token:revoke`) or let them expire.
