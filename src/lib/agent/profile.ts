import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";

// Unit tests use a fictional profile so real personal data never lands in test output.
const PROFILE_FILE = process.env.NODE_ENV === "test" ? "profile.fixture.md" : "profile.md";

let cached: Promise<string> | undefined;

export function loadProfile(): Promise<string> {
  cached ??= readFile(path.join(process.cwd(), PROFILE_FILE), "utf8").catch((err) => {
    cached = undefined; // retry on the next call instead of caching the failure
    throw err;
  });
  return cached;
}

/** Body of the "## Podsumowanie" section, without author notes (blockquotes). */
export function extractSummary(profile: string): string {
  const lines = profile.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Podsumowanie\b/.test(l));
  if (start === -1) throw new Error("Profile has no '## Podsumowanie' section");
  const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  return lines
    .slice(start + 1, end === -1 ? undefined : end)
    .filter((l) => !l.startsWith(">"))
    .join("\n")
    .trim();
}

export async function getSummary(): Promise<string> {
  return extractSummary(await loadProfile());
}
