import { Redis } from "@upstash/redis";

/** The subset of the Upstash client this app uses; tests pass an in-memory fake. */
export type Store = Pick<Redis, "get" | "set" | "sadd" | "smembers" | "incr" | "incrby" | "expire">;

let client: Redis | undefined;

export function getRedis(): Redis {
  client ??= Redis.fromEnv(); // UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN
  return client;
}
