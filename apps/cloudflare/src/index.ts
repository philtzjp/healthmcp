import { createHealthMcpHandler, readConfigFromRecord } from "@healthmcp/core";

import { CloudflareKvStore } from "./kv-store.ts";

export interface Env {
  OAUTH_KV: KVNamespace;
  OURA_CLIENT_ID?: string;
  OURA_CLIENT_SECRET?: string;
  ALLOWED_OURA_EMAIL?: string;
  ALLOWED_OURA_USER_ID?: string;
  BASE_URL?: string;
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const config = readConfigFromRecord({
      OURA_CLIENT_ID: env.OURA_CLIENT_ID,
      OURA_CLIENT_SECRET: env.OURA_CLIENT_SECRET,
      ALLOWED_OURA_EMAIL: env.ALLOWED_OURA_EMAIL,
      ALLOWED_OURA_USER_ID: env.ALLOWED_OURA_USER_ID,
      BASE_URL: env.BASE_URL,
    });
    const store = new CloudflareKvStore(env.OAUTH_KV);
    const handler = createHealthMcpHandler(config, store);
    return handler(request);
  },
};
