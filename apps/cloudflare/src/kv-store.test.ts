import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CloudflareKvStore } from "./kv-store.ts";

void describe("CloudflareKvStore", async () => {
  await it("delegates get, put, and delete with minimum TTL clamping", async () => {
    const calls: { op: string; key: string; value?: string; ttl?: number }[] = [];
    const fakeKv = {
      async get(key: string) {
        calls.push({ op: "get", key });
        return "stored-value";
      },
      async put(key: string, value: string, options?: { expirationTtl?: number }) {
        calls.push({
          op: "put",
          key,
          value,
          ...(options?.expirationTtl !== undefined ? { ttl: options.expirationTtl } : {}),
        });
      },
      async delete(key: string) {
        calls.push({ op: "delete", key });
      },
    } as unknown as KVNamespace;

    const store = new CloudflareKvStore(fakeKv);
    assert.equal(await store.get("k1"), "stored-value");
    await store.put("k2", "v2", 10);
    await store.put("k3", "v3");
    await store.delete("k1");

    assert.deepEqual(calls, [
      { op: "get", key: "k1" },
      { op: "put", key: "k2", value: "v2", ttl: 60 },
      { op: "put", key: "k3", value: "v3" },
      { op: "delete", key: "k1" },
    ]);
  });
});
