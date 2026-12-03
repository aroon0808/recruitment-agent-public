// Token administration — CLI only, there are deliberately no admin HTTP endpoints.
// Usage:
//   npm run token:create -- --label "recruiter-x" --days 14 [--requests-per-day 200] [--tokens-per-day 1000000]
//   npm run token:list
//   npm run token:revoke -- --id <id>
import { parseArgs } from "node:util";
import { getRedis } from "@/lib/redis";
import { createToken, isActive, listTokens, revokeToken } from "@/lib/security/tokens";

function positiveInt(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`--${name} must be a positive integer`);
  return n;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      label: { type: "string" },
      days: { type: "string" },
      id: { type: "string" },
      "requests-per-day": { type: "string" },
      "tokens-per-day": { type: "string" },
    },
  });
  const redis = getRedis();

  switch (command) {
    case "create": {
      if (!values.label) throw new Error("--label is required");
      const days = positiveInt(values.days, "days");
      if (!days) throw new Error("--days is required");
      const { token, record } = await createToken(redis, {
        label: values.label,
        days,
        dailyRequestLimit: positiveInt(values["requests-per-day"], "requests-per-day"),
        dailyTokenLimit: positiveInt(values["tokens-per-day"], "tokens-per-day"),
      });
      console.log(`Created token id=${record.id} label="${record.label}" expires=${record.expiresAt}`);
      console.log(`requests/day=${record.dailyRequestLimit} llm-tokens/day=${record.dailyTokenLimit}`);
      console.log("\nToken (shown ONCE, only its HMAC is stored):\n");
      console.log(token);
      return;
    }
    case "list": {
      const records = await listTokens(redis);
      console.table(
        records.map((r) => ({
          id: r.id,
          label: r.label,
          expiresAt: r.expiresAt,
          revoked: r.revoked,
          active: isActive(r),
        })),
      );
      return;
    }
    case "revoke": {
      if (!values.id) throw new Error("--id is required");
      if (!(await revokeToken(redis, values.id))) throw new Error(`No token with id ${values.id}`);
      console.log(`Revoked ${values.id}`);
      return;
    }
    default:
      throw new Error("Usage: token.ts create|list|revoke [options]");
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
