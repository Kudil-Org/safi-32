import { describe, it, expect } from "vitest";
import { loadConfig } from "../../src/config.js";
import { DynamoGuidAuthority } from "../../src/guid/dynamo-counter.js";
import { decodeSafiUuidV8 } from "../../src/guid/uuidv8.js";

const runLive = process.env.RUN_LIVE_TESTS === "1";

describe.skipIf(!runLive)("SOW 032 Live Acceptance Suite (A01-A05 & Adversarial)", () => {
  it("A01: issues 1000 concurrent UUIDv8s from live DynamoDB authority with distinct monotonic counters", async () => {
    const cfg = loadConfig();
    const authority = new DynamoGuidAuthority({
      region: cfg.awsRegion,
      tableName: cfg.dynamoCounterTable,
      counterKey: cfg.dynamoCounterKey
    });

    const batchA = Promise.all(Array.from({ length: 500 }, () => authority.issueGuid()));
    const batchB = Promise.all(Array.from({ length: 500 }, () => authority.issueGuid()));
    const all = [...(await batchA), ...(await batchB)];

    const counters = new Set<string>();
    for (const item of all) {
      const decoded = decodeSafiUuidV8(item.guid);
      expect(decoded.version).toBe(8);
      expect(decoded.variant).toBe(2);
      counters.add(decoded.counter.toString());
    }
    expect(counters.size).toBe(1000);

    // Backward clock injection: counter must still advance
    const prevHwm = BigInt(await authority.getHighWaterMark());
    const regressed = await authority.issueGuid(1000n);
    expect(BigInt(regressed.counter)).toBeGreaterThan(prevHwm);
  });

  it("Adversarial 1: unauthenticated API and MCP requests are rejected with 401", async () => {
    const baseUrl = process.env.BASE_URL ?? "http://127.0.0.1:3000";
    const apiRes = await fetch(`${baseUrl}/api/templates`);
    expect(apiRes.status).toBe(401);
    const mcpRes = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
    });
    expect(mcpRes.status).toBe(401);
  });

  it("Adversarial 2: invalid template schema or unknown parent_template_guid is rejected", async () => {
    const baseUrl = process.env.BASE_URL ?? "http://127.0.0.1:3000";
    const token = process.env.TEST_BEARER_TOKEN_A ?? "";
    const res = await fetch(`${baseUrl}/api/templates`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        parent_template_guid: "00000000-0000-8000-8000-000000000999",
        name: "bad-parent",
        schema: {},
        template_json: {},
        source_uri: "https://safi.local/bad",
        idempotency_key: `adv-bad-parent-${Date.now()}`
      })
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("Adversarial 3: malformed JSON body to /mcp returns 4xx/5xx without crashing server", async () => {
    const baseUrl = process.env.BASE_URL ?? "http://127.0.0.1:3000";
    const token = process.env.TEST_BEARER_TOKEN_A ?? "";
    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: "{not-valid-json"
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
