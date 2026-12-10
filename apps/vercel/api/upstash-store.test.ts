import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { UpstashRedisStore } from "./upstash-store.ts";

void describe("UpstashRedisStore", async () => {
  await it("sends GET, SET with EX, and DEL commands over REST", async () => {
    const commands: unknown[] = [];
    const mockFetch = async function (
      this: unknown,
      _input: string | URL | Request,
      init?: RequestInit,
    ) {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Illegal invocation: function called with incorrect `this` reference");
      }
      const rawBody = typeof init?.body === "string" ? init.body : "[]";
      const command = JSON.parse(rawBody) as unknown[];
      commands.push(command);
      if (command[0] === "GET") {
        return new Response(JSON.stringify({ result: "hello" }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: "OK" }), { status: 200 });
    } as typeof fetch;

    const store = new UpstashRedisStore("https://redis.example.com/", "token-123", mockFetch);
    assert.equal(await store.get("a"), "hello");
    await store.put("b", "val", 120);
    await store.put("c", "forever");
    await store.delete("a");

    assert.deepEqual(commands, [
      ["GET", "a"],
      ["SET", "b", "val", "EX", 120],
      ["SET", "c", "forever"],
      ["DEL", "a"],
    ]);
  });
});
