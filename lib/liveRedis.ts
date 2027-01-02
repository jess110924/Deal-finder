import { Redis } from "@upstash/redis";

let redis: Redis | null = null;

/** The /live features degrade without a database, so this returns null rather than throwing. */
export function getLiveRedis(): Redis | null {
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) return null;
  return (redis ??= Redis.fromEnv());
}
