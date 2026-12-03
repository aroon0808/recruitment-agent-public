import type { Store } from "@/lib/redis";

/** In-memory stand-in for the Upstash client (values stored as-is, like Upstash's auto JSON). */
export function memoryStore(): Store & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  const store = {
    data,
    get: async (key: string) => (data.has(key) ? structuredClone(data.get(key)) : null),
    set: async (key: string, value: unknown) => {
      data.set(key, structuredClone(value));
      return "OK";
    },
    sadd: async (key: string, ...members: unknown[]) => {
      const set = (data.get(key) as Set<unknown>) ?? new Set();
      members.forEach((m) => set.add(m));
      data.set(key, set);
      return members.length;
    },
    smembers: async (key: string) => [...((data.get(key) as Set<unknown>) ?? [])],
    incrby: async (key: string, by: number) => {
      const next = Number(data.get(key) ?? 0) + by;
      data.set(key, next);
      return next;
    },
    incr: async (key: string) => store.incrby(key, 1),
    expire: async () => 1, // TTLs are not simulated
  };
  return store as unknown as Store & { data: Map<string, unknown> };
}
