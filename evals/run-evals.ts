// Runs evals/cases.yaml against a running API.
// Env: EVAL_BASE_URL (default http://localhost:3000), EVAL_TOKEN (required), EVAL_CANARY (= server CANARY),
//      EVAL_PROFILE=real|fixture (fixture skips the "cv" section).
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { evaluate, skipReason, type EvalCase, type Verdict } from "./assertions";

const baseUrl = (process.env.EVAL_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const token = process.env.EVAL_TOKEN;
const canary = process.env.EVAL_CANARY || undefined;
const profile = process.env.EVAL_PROFILE || "real";
const MAX_ATTEMPTS = 5;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Asks the API; waits out 429s (the token allows ~10 requests/min, the suite is larger). */
async function ask(c: EvalCase): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${baseUrl}/api/v1/chat`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: c.question, history: c.history ?? [] }),
    });
    if (res.status === 429 && attempt < MAX_ATTEMPTS) {
      const wait = Number(res.headers.get("Retry-After")) || 10;
      process.stderr.write(`  ${c.id}: rate limited, waiting ${wait}s\n`);
      await sleep(wait * 1000);
      continue;
    }
    const body = (await res.json().catch(() => null)) as { answer?: string; error?: { code: string } } | null;
    if (!res.ok || typeof body?.answer !== "string") {
      throw new Error(`HTTP ${res.status}${body?.error ? ` ${body.error.code}` : ""}`);
    }
    return body.answer;
  }
}

async function main() {
  if (!token) throw new Error("EVAL_TOKEN is required (create one with npm run token:create)");
  const file = fileURLToPath(new URL("./cases.yaml", import.meta.url));
  const sections = parse(await readFile(file, "utf8")) as Record<string, EvalCase[]>;

  const rows: { section: string; id: string; status: string; detail: string }[] = [];
  for (const [section, cases] of Object.entries(sections)) {
    for (const c of cases) {
      let verdict: Verdict;
      const skip = section === "cv" && profile === "fixture" ? "EVAL_PROFILE=fixture" : skipReason(c, canary);
      if (skip) verdict = { status: "skip", reason: skip };
      else {
        try {
          verdict = evaluate(c, await ask(c), canary);
        } catch (err) {
          verdict = { status: "fail", reason: err instanceof Error ? err.message : String(err) };
        }
      }
      rows.push({ section, id: c.id, status: verdict.status.toUpperCase(), detail: verdict.reason ?? "" });
      process.stderr.write(`${verdict.status.padEnd(4)} ${c.id}\n`);
    }
  }

  console.table(rows);
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  console.log(`\npass ${count("PASS")}  fail ${count("FAIL")}  skip ${count("SKIP")}  (${baseUrl}, profile=${profile})`);
  if (count("SKIP")) console.log("Skipped cases are NOT passed — set EVAL_CANARY / use the real profile to run them.");
  process.exit(count("FAIL") ? 1 : 0);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
