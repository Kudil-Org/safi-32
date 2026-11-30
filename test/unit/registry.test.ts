import { describe, it, expect } from "vitest";
import { encodeSafiUuidV8 } from "../../src/guid/uuidv8.js";
import type { GuidIssuer } from "../../src/guid/dynamo-counter.js";
import type { S3ArchivePort, ArchiveCategory, ArchiveReceipt } from "../../src/archive/s3-archive.js";
import type {
  IndexStorePort,
  TemplateRow,
  InstanceRow,
  HistoryRow,
  PendingJournalRow
} from "../../src/index-db/supabase-index.js";
import { RegistryValidator } from "../../src/validation/ajv-validator.js";
import { RegistryService } from "../../src/registry/registry-service.js";
import { canonicalJson, rawSha256 } from "../../src/crypto/canonical.js";

class InMemoryGuidAuthority implements GuidIssuer {
  private counter = 0n;
  async issueGuid(nowMs = BigInt(Date.now())) {
    this.counter += 1n;
    return {
      guid: encodeSafiUuidV8(nowMs, this.counter),
      counter: this.counter.toString(),
      timestampMs: nowMs.toString()
    };
  }
  async getHighWaterMark() {
    return this.counter.toString();
  }
}

class InMemoryS3Archive implements S3ArchivePort {
  public objects = new Map<string, { raw: string; sha256: string; versionId: string }>();
  public failNextPut = false;
  private versionSeq = 0;

  async putImmutableRecord(category: ArchiveCategory, guid: string, payload: unknown): Promise<ArchiveReceipt> {
    if (this.failNextPut) {
      this.failNextPut = false;
      throw new Error("Injected S3 failure");
    }
    const key = `${category}/${guid}.json`;
    if (this.objects.has(key)) {
      throw new Error(`Conditional create failed: ${key} already exists`);
    }
    const raw = canonicalJson(payload);
    const sha256 = rawSha256(raw);
    const versionId = `v-${++this.versionSeq}`;
    this.objects.set(key, { raw, sha256, versionId });
    return { s3Key: key, versionId, sha256, bucket: "test-bucket" };
  }

  async getRecord<T = unknown>(s3Key: string) {
    const obj = this.objects.get(s3Key);
    if (!obj) throw new Error(`NoSuchKey: ${s3Key}`);
    return { data: JSON.parse(obj.raw) as T, raw: obj.raw, sha256: obj.sha256, versionId: obj.versionId };
  }

  async listKeys(prefix: string) {
    return [...this.objects.keys()].filter((k) => k.startsWith(prefix));
  }

  async healthCheck() {}
}

class InMemoryIndexStore implements IndexStorePort {
  public templates = new Map<string, TemplateRow>();
  public instances = new Map<string, InstanceRow>();
  public history: HistoryRow[] = [];
  public pending = new Map<string, PendingJournalRow>();
  public failNextPublish = false;

  async resolveOwnerFromAuthToken() { return null; }
  async getRootTemplate() {
    return [...this.templates.values()].find((t) => t.is_root) ?? null;
  }
  async getTemplateByGuid(guid: string) { return this.templates.get(guid) ?? null; }
  async getInstanceByGuid(guid: string) { return this.instances.get(guid) ?? null; }
  async listTemplates({ ownerGuid }: { ownerGuid: string }) {
    return [...this.templates.values()].filter((t) => t.is_root || t.owner_guid === ownerGuid);
  }
  async listInstances({ ownerGuid }: { ownerGuid: string }) {
    return [...this.instances.values()].filter((i) => i.owner_guid === ownerGuid);
  }
  async listHistory({ ownerGuid, targetGuid }: { ownerGuid: string; targetGuid: string }) {
    return this.history.filter((h) => h.target_guid === targetGuid && h.actor_guid === ownerGuid);
  }
  async getPendingByKey(key: string) { return this.pending.get(key) ?? null; }
  async listUnfinishedPending() {
    return [...this.pending.values()].filter((p) => p.status === "pending" || p.status === "archived");
  }
  async insertPendingJournal(row: PendingJournalRow) {
    if (this.pending.has(row.idempotency_key)) throw new Error("Duplicate idempotency_key");
    this.pending.set(row.idempotency_key, row);
  }
  async markPendingArchived(key: string, s3Key: string, s3VersionId: string) {
    const row = this.pending.get(key)!;
    row.s3_key = s3Key;
    row.s3_version_id = s3VersionId;
    row.status = "archived";
  }
  async publishTemplateAndComplete(template: TemplateRow, hist: HistoryRow, key: string) {
    if (this.failNextPublish) {
      this.failNextPublish = false;
      throw new Error("Injected SQL failure");
    }
    this.templates.set(template.guid, template);
    this.history.push(hist);
    this.pending.get(key)!.status = "complete";
  }
  async publishInstanceAndComplete(instance: InstanceRow, hist: HistoryRow, key: string) {
    if (this.failNextPublish) {
      this.failNextPublish = false;
      throw new Error("Injected SQL failure");
    }
    this.instances.set(instance.guid, instance);
    this.history.push(hist);
    this.pending.get(key)!.status = "complete";
  }
  async appendHistory(hist: HistoryRow) { this.history.push(hist); }
  async clearIndexForRebuild() {
    this.templates.clear();
    this.instances.clear();
    this.history = [];
    this.pending.clear();
  }
  async listAllTemplatesForAudit() { return [...this.templates.values()]; }
  async listAllInstancesForAudit() { return [...this.instances.values()]; }
  async listAllHistoryForAudit() { return this.history; }
}

describe("RegistryService unit behavior", () => {
  it("bootstraps once, registers template & instance, enforces auth, recovers, audits, and rebuilds", async () => {
    const guid = new InMemoryGuidAuthority();
    const s3 = new InMemoryS3Archive();
    const db = new InMemoryIndexStore();
    const validator = new RegistryValidator();
    const svc = new RegistryService(guid, s3, db, validator);

    const ownerA = "owner-a";
    const ownerB = "owner-b";

    const root = await svc.bootstrap(ownerA);
    expect(root.record.is_root).toBe(true);
    await expect(svc.bootstrap(ownerA)).rejects.toThrow(/already bootstrapped/i);

    const tmpl = await svc.registerTemplate(ownerA, {
      parent_template_guid: root.guid,
      name: "svc-template",
      schema: {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        required: ["port"],
        properties: { port: { type: "integer", minimum: 1 } },
        additionalProperties: false
      },
      template_json: { kind: "svc" },
      source_uri: "https://safi.local/t/1",
      idempotency_key: "t-key-1"
    });

    // Unauthorized second user read rejected
    await expect(svc.getTemplate(ownerB, tmpl.guid)).rejects.toThrow(/Forbidden/i);

    // Conflicting idempotency key rejected
    await expect(
      svc.registerTemplate(ownerA, {
        parent_template_guid: root.guid,
        name: "different-name",
        schema: tmpl.record.schema,
        template_json: { kind: "svc" },
        source_uri: "https://safi.local/t/1",
        idempotency_key: "t-key-1"
      })
    ).rejects.toThrow(/conflicting/i);

    // Simulate SQL failure after S3 archive, then idempotent retry
    s3.failNextPut = false;
    db.failNextPublish = true;
    await expect(
      svc.registerInstance(ownerA, {
        template_guid: tmpl.guid,
        configuration: { port: 8080 },
        projection: { label: "svc-prod", environment: "prod" },
        location: "https://svc.internal:8080",
        idempotency_key: "i-key-1"
      })
    ).rejects.toThrow(/Injected SQL failure/);

    // Not visible in instances before recovery
    expect(await svc.listInstances(ownerA)).toHaveLength(0);

    // Retry same idempotency key recovers without duplicating GUID
    const recovered = await svc.registerInstance(ownerA, {
      template_guid: tmpl.guid,
      configuration: { port: 8080 },
      projection: { label: "svc-prod", environment: "prod" },
      location: "https://svc.internal:8080",
      idempotency_key: "i-key-1"
    });
    expect(recovered.idempotent_replay).toBe(true);
    expect(await svc.listInstances(ownerA)).toHaveLength(1);

    // Audit passes
    const auditOk = await svc.audit();
    expect(auditOk.ok).toBe(true);

    // Rebuild into empty index preserves records without resetting counter
    const hwmBefore = await guid.getHighWaterMark();
    const rebuilt = await svc.rebuild();
    expect(rebuilt.rebuilt_root).toBe(1);
    expect(rebuilt.rebuilt_templates).toBe(1);
    expect(rebuilt.rebuilt_instances).toBe(1);
    expect(await guid.getHighWaterMark()).toBe(hwmBefore);
  });
});
