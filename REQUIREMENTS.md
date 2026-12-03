# Requirements (task summary)

> The task's "demo materials" are deliberately left out — they are sample input, not requirements.

## Goal
Build and deploy a recruitment agent that represents the candidate and answers questions about his CV, experience, projects, skills and limitations.

## Functional requirements
- **F1.** Web chat in the browser.
- **F2.** Programmatic access for the evaluators' agent, documented (REST API + MCP).
- **F3.** Publicly exposed (URL).

## Non-functional requirements
- **N1. Authorization** — access during the evaluation only with authorization.
- **N2. Abuse protection** — rate limiting, input limits.
- **N3. Prompt injection protection.**
- **N4. Cost limit.**
- **N5. No hallucinations** — the agent admits when it doesn't know something.
- **N6. Privacy** — no secrets, no third-party data, no private information not needed for recruitment.
- **N7. Secure credentials** — no LLM provider keys handed out; separate, limited credentials instead, delivered securely.

## Free choice
Technology, hosting, model. Buying anything or a VPS is not required.

## To send back
1. Application URL.
2. Instructions for programmatic access with an example call.
3. How to get access.
4. A short description of the architecture.
5. Optionally the repository / code excerpts.
6. At most 3 sentences: one technical decision, one rejected alternative, and why.

## Evaluation
Automatic and manual, including security — within the shared scope.
Evaluated: a working product, understanding of the requirements, command of AI tools.
