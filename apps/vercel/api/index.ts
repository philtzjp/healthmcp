import { createHealthMcpHandler, readConfigFromRecord } from "@healthmcp/core";

import { UpstashRedisStore } from "./upstash-store.ts";

function createHandlerFromEnv(): (request: Request) => Promise<Response> {
  const restUrl = process.env["UPSTASH_REDIS_REST_URL"]?.trim();
  const restToken = process.env["UPSTASH_REDIS_REST_TOKEN"]?.trim();
  if (!restUrl || !restToken) {
    throw new Error("UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be configured");
  }
  const config = readConfigFromRecord(process.env);
  const store = new UpstashRedisStore(restUrl, restToken);
  return createHealthMcpHandler(config, store);
}

export function GET(request: Request): Promise<Response> {
  return createHandlerFromEnv()(request);
}

export function POST(request: Request): Promise<Response> {
  return createHandlerFromEnv()(request);
}

export function DELETE(request: Request): Promise<Response> {
  return createHandlerFromEnv()(request);
}
