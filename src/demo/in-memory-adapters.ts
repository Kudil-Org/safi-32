import { encodeSafiUuidV8 } from "../guid/uuidv8.js";
import type { GuidIssuer } from "../guid/dynamo-counter.js";
import type { S3ArchivePort, ArchiveCategory, ArchiveReceipt } from "../archive/s3-archive.js";
import type {
  IndexStorePort,
  TemplateRow,
  InstanceRow,
  HistoryRow,
  PendingJournalRow
} from "../index-db/supabase-index.js";
import { canonicalJson, rawSha256 } from "../crypto/canonical.js";

export class DemoGuidAuthority implements GuidIssuer {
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

export class DemoS3Archive implements S3ArchivePort {
  private objects = new Map<string, { raw: string; sha256: string; versionId: string }>();
  private versionSeq = 0;

  async putImmutableRecord(category: ArchiveCategory, guid: string, payload: unknown): Promise<ArchiveReceipt> {
    const key = `${category}/${guid}.json`;
    if (this.objects.has(key)) {
      throw new Error(`Conditional create failed: ${key} already exists`);
    }
    const raw = canonicalJson(payload);
    const sha256 = rawSha256(raw);
    const versionId = `demo-v-${++this.versionSeq}`;
    this.objects.set(key, { raw, sha256, versionId });
    return { s3Key: key, versionId, sha256, bucket: "demo-safi-archive" };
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

export class DemoIndexStore implements IndexStorePort {
  private templates = new Map<string, TemplateRow>();
  private instances = new Map<string, InstanceRow>();
  private history: HistoryRow[] = [];
  private pending = new Map<string, PendingJournalRow>();

  async resolveOwnerFromAuthToken(token: string) {
    if (token === "demo-token-1") return "00000000-0000-8000-8000-000000000001";
    if (token === "demo-token-2") return "00000000-0000-8000-8000-000000000002";
    return null;
  }

  async getRootTemplate() {
    return [...this.templates.values()].find((t) => t.is_root) ?? null;
  }
  async getTemplateByGuid(guid: string) {
    return this.templates.get(guid) ?? null;
  }
  async getInstanceByGuid(guid: string) {
    return this.instances.get(guid) ?? null;
  }
  async listTemplates({ ownerGuid, search, limit = 50 }: { ownerGuid: string; search?: string; limit?: number }) {
    return [...this.templates.values()]
      .filter((t) => (t.is_root || t.owner_guid === ownerGuid) && (!search || t.name.toLowerCase().includes(search.toLowerCase())))
      .slice(0, limit);
  }
  async listInstances({ ownerGuid, templateGuid, search, limit = 50 }: { ownerGuid: string; templateGuid?: string; search?: string; limit?: number }) {
    return [...this.instances.values()]
      .filter(
        (i) =>
          i.owner_guid === ownerGuid &&
          (!templateGuid || i.template_guid === templateGuid) &&
          (!search || i.location.toLowerCase().includes(search.toLowerCase()))
      )
      .slice(0, limit);
  }
  async listHistory({ ownerGuid, targetGuid }: { ownerGuid: string; targetGuid: string }) {
    return this.history.filter((h) => h.target_guid === targetGuid && h.actor_guid === ownerGuid);
  }
  async getPendingByKey(key: string) {
    return this.pending.get(key) ?? null;
  }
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
    this.templates.set(template.guid, template);
    this.history.push(hist);
    this.pending.get(key)!.status = "complete";
  }
  async publishInstanceAndComplete(instance: InstanceRow, hist: HistoryRow, key: string) {
    this.instances.set(instance.guid, instance);
    this.history.push(hist);
    this.pending.get(key)!.status = "complete";
  }
  async appendHistory(hist: HistoryRow) {
    this.history.push(hist);
  }
  async clearIndexForRebuild() {
    this.templates.clear();
    this.instances.clear();
    this.history = [];
    this.pending.clear();
  }
  async listAllTemplatesForAudit() {
    return [...this.templates.values()];
  }
  async listAllInstancesForAudit() {
    return [...this.instances.values()];
  }
  async listAllHistoryForAudit() {
    return this.history;
  }
}
