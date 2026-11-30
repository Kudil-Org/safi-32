import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { GuidIssuer } from "../guid/dynamo-counter.js";
import type { S3ArchivePort, ArchiveReceipt } from "../archive/s3-archive.js";
import type {
  HistoryRow,
  IndexStorePort,
  InstanceRow,
  TemplateRow
} from "../index-db/supabase-index.js";
import { canonicalSha256 } from "../crypto/canonical.js";
import { RegistryValidator } from "../validation/ajv-validator.js";

export interface RegisterTemplateInput {
  parent_template_guid: string;
  name: string;
  schema: Record<string, unknown>;
  template_json: Record<string, unknown>;
  source_uri: string;
  idempotency_key: string;
}

export interface RegisterInstanceInput {
  template_guid: string;
  configuration: Record<string, unknown>;
  projection: Record<string, unknown>;
  location: string;
  idempotency_key: string;
}

export interface RegistrationResult<T> {
  guid: string;
  status: "complete";
  receipt: ArchiveReceipt;
  record: T;
  idempotent_replay: boolean;
}

export interface AuditReport {
  ok: boolean;
  checked_templates: number;
  checked_instances: number;
  checked_history: number;
  errors: string[];
}

export interface RebuildReport {
  rebuilt_root: number;
  rebuilt_templates: number;
  rebuilt_instances: number;
  rebuilt_history: number;
}

export class RegistryError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export class RegistryService {
  constructor(
    private readonly guidIssuer: GuidIssuer,
    private readonly archive: S3ArchivePort,
    private readonly index: IndexStorePort,
    private readonly validator: RegistryValidator
  ) {}

  async issueGuid(): Promise<{ guid: string; counter: string; timestampMs: string }> {
    return this.guidIssuer.issueGuid();
  }

  async bootstrap(ownerGuid: string): Promise<RegistrationResult<TemplateRow>> {
    const existingRoot = await this.index.getRootTemplate();
    if (existingRoot) {
      throw new RegistryError("Root Template already bootstrapped; bootstrap is once-only", 409);
    }

    const rootPath = resolve(process.cwd(), "templates/root-template.json");
    const rootDef = JSON.parse(readFileSync(rootPath, "utf8")) as {
      name: string;
      source_uri: string;
      idempotency_key: string;
      schema: Record<string, unknown>;
      template_json: Record<string, unknown>;
    };

    const requestPayload = {
      operation: "bootstrap",
      owner_guid: ownerGuid,
      name: rootDef.name,
      schema: rootDef.schema,
      template_json: rootDef.template_json,
      source_uri: rootDef.source_uri
    };
    const payloadHash = canonicalSha256(requestPayload);

    const existingPending = await this.index.getPendingByKey(rootDef.idempotency_key);
    if (existingPending) {
      if (existingPending.payload_hash !== payloadHash) {
        throw new RegistryError("Conflicting idempotency key for bootstrap", 409);
      }
      if (existingPending.status === "complete") {
        const row = await this.index.getTemplateByGuid(existingPending.guid);
        if (row) {
          return {
            guid: row.guid,
            status: "complete",
            receipt: {
              s3Key: row.s3_key,
              versionId: row.s3_version_id,
              sha256: row.content_hash,
              bucket: ""
            },
            record: row,
            idempotent_replay: true
          };
        }
      }
    }

    this.validator.validateChildSchemaAgainstRootMeta(rootDef.schema);
    this.validator.validateConfigurationAgainstTemplateSchema(rootDef.template_json, rootDef.schema);

    const { guid } = await this.guidIssuer.issueGuid();
    const nowUtc = new Date().toISOString();
    const envelope: Record<string, unknown> = {
      guid,
      owner_guid: ownerGuid,
      parent_template_guid: null,
      name: rootDef.name,
      schema: rootDef.schema,
      template_json: rootDef.template_json,
      source_uri: rootDef.source_uri,
      content_hash: payloadHash,
      created_at_utc: nowUtc,
      idempotency_key: rootDef.idempotency_key,
      is_root: true
    };
    this.validator.validateTemplateEnvelope(envelope);

    await this.index.insertPendingJournal({
      idempotency_key: rootDef.idempotency_key,
      operation: "bootstrap",
      guid,
      owner_guid: ownerGuid,
      payload_hash: payloadHash,
      envelope,
      status: "pending",
      created_at_utc: nowUtc,
      updated_at_utc: nowUtc
    });

    const receipt = await this.archive.putImmutableRecord("root", guid, envelope);
    await this.index.markPendingArchived(rootDef.idempotency_key, receipt.s3Key, receipt.versionId);

    const templateRow: TemplateRow = {
      guid,
      owner_guid: ownerGuid,
      parent_template_guid: null,
      name: rootDef.name,
      schema: rootDef.schema,
      template_json: rootDef.template_json,
      source_uri: rootDef.source_uri,
      content_hash: receipt.sha256,
      idempotency_key: rootDef.idempotency_key,
      is_root: true,
      s3_key: receipt.s3Key,
      s3_version_id: receipt.versionId,
      status: "complete",
      created_at_utc: nowUtc
    };

    const historyGuid = (await this.guidIssuer.issueGuid()).guid;
    const historyRow: HistoryRow = {
      guid: historyGuid,
      target_guid: guid,
      target_type: "root",
      event_type: "BOOTSTRAPPED",
      actor_guid: ownerGuid,
      request_key: rootDef.idempotency_key,
      content_hash: receipt.sha256,
      s3_key: receipt.s3Key,
      s3_version_id: receipt.versionId,
      status: "complete",
      created_at_utc: nowUtc
    };
    await this.archive.putImmutableRecord("history", historyGuid, historyRow);
    await this.index.publishTemplateAndComplete(templateRow, historyRow, rootDef.idempotency_key);

    return { guid, status: "complete", receipt, record: templateRow, idempotent_replay: false };
  }

  async registerTemplate(ownerGuid: string, input: RegisterTemplateInput): Promise<RegistrationResult<TemplateRow>> {
    const requestPayload = {
      operation: "register_template",
      owner_guid: ownerGuid,
      parent_template_guid: input.parent_template_guid,
      name: input.name,
      schema: input.schema,
      template_json: input.template_json,
      source_uri: input.source_uri
    };
    const payloadHash = canonicalSha256(requestPayload);

    const existingPending = await this.index.getPendingByKey(input.idempotency_key);
    if (existingPending) {
      if (existingPending.payload_hash !== payloadHash || existingPending.owner_guid !== ownerGuid) {
        throw new RegistryError("Duplicate idempotency_key with conflicting payload or owner", 409);
      }
      if (existingPending.status === "complete") {
        const existingRow = await this.index.getTemplateByGuid(existingPending.guid);
        if (existingRow) {
          return {
            guid: existingRow.guid,
            status: "complete",
            receipt: {
              s3Key: existingRow.s3_key,
              versionId: existingRow.s3_version_id,
              sha256: existingRow.content_hash,
              bucket: ""
            },
            record: existingRow,
            idempotent_replay: true
          };
        }
      }
      if (existingPending.status === "archived" && existingPending.s3_key && existingPending.s3_version_id) {
        await this.reconcileSingle(existingPending);
        const reconciled = await this.index.getTemplateByGuid(existingPending.guid);
        if (reconciled) {
          return {
            guid: reconciled.guid,
            status: "complete",
            receipt: {
              s3Key: reconciled.s3_key,
              versionId: reconciled.s3_version_id,
              sha256: reconciled.content_hash,
              bucket: ""
            },
            record: reconciled,
            idempotent_replay: true
          };
        }
      }
    }

    const parent = await this.index.getTemplateByGuid(input.parent_template_guid);
    if (!parent) {
      throw new RegistryError(`Parent template not found: ${input.parent_template_guid}`, 404);
    }

    this.validator.validateChildSchemaAgainstRootMeta(input.schema);

    const { guid } = await this.guidIssuer.issueGuid();
    const nowUtc = new Date().toISOString();
    const envelope: Record<string, unknown> = {
      guid,
      owner_guid: ownerGuid,
      parent_template_guid: input.parent_template_guid,
      name: input.name,
      schema: input.schema,
      template_json: input.template_json,
      source_uri: input.source_uri,
      content_hash: payloadHash,
      created_at_utc: nowUtc,
      idempotency_key: input.idempotency_key,
      is_root: false
    };
    this.validator.validateTemplateEnvelope(envelope);

    await this.index.insertPendingJournal({
      idempotency_key: input.idempotency_key,
      operation: "register_template",
      guid,
      owner_guid: ownerGuid,
      payload_hash: payloadHash,
      envelope,
      status: "pending",
      created_at_utc: nowUtc,
      updated_at_utc: nowUtc
    });

    const receipt = await this.archive.putImmutableRecord("templates", guid, envelope);
    await this.index.markPendingArchived(input.idempotency_key, receipt.s3Key, receipt.versionId);

    const templateRow: TemplateRow = {
      guid,
      owner_guid: ownerGuid,
      parent_template_guid: input.parent_template_guid,
      name: input.name,
      schema: input.schema,
      template_json: input.template_json,
      source_uri: input.source_uri,
      content_hash: receipt.sha256,
      idempotency_key: input.idempotency_key,
      is_root: false,
      s3_key: receipt.s3Key,
      s3_version_id: receipt.versionId,
      status: "complete",
      created_at_utc: nowUtc
    };

    const historyGuid = (await this.guidIssuer.issueGuid()).guid;
    const historyRow: HistoryRow = {
      guid: historyGuid,
      target_guid: guid,
      target_type: "template",
      event_type: "REGISTERED",
      actor_guid: ownerGuid,
      request_key: input.idempotency_key,
      content_hash: receipt.sha256,
      s3_key: receipt.s3Key,
      s3_version_id: receipt.versionId,
      status: "complete",
      created_at_utc: nowUtc
    };
    await this.archive.putImmutableRecord("history", historyGuid, historyRow);
    await this.index.publishTemplateAndComplete(templateRow, historyRow, input.idempotency_key);

    return { guid, status: "complete", receipt, record: templateRow, idempotent_replay: false };
  }

  async registerInstance(ownerGuid: string, input: RegisterInstanceInput): Promise<RegistrationResult<InstanceRow>> {
    const requestPayload = {
      operation: "register_instance",
      owner_guid: ownerGuid,
      template_guid: input.template_guid,
      configuration: input.configuration,
      projection: input.projection,
      location: input.location
    };
    const payloadHash = canonicalSha256(requestPayload);

    const existingPending = await this.index.getPendingByKey(input.idempotency_key);
    if (existingPending) {
      if (existingPending.payload_hash !== payloadHash || existingPending.owner_guid !== ownerGuid) {
        throw new RegistryError("Duplicate idempotency_key with conflicting payload or owner", 409);
      }
      if (existingPending.status === "complete") {
        const existingRow = await this.index.getInstanceByGuid(existingPending.guid);
        if (existingRow) {
          return {
            guid: existingRow.guid,
            status: "complete",
            receipt: {
              s3Key: existingRow.s3_key,
              versionId: existingRow.s3_version_id,
              sha256: existingRow.content_hash,
              bucket: ""
            },
            record: existingRow,
            idempotent_replay: true
          };
        }
      }
      if (existingPending.status === "archived" && existingPending.s3_key && existingPending.s3_version_id) {
        await this.reconcileSingle(existingPending);
        const reconciled = await this.index.getInstanceByGuid(existingPending.guid);
        if (reconciled) {
          return {
            guid: reconciled.guid,
            status: "complete",
            receipt: {
              s3Key: reconciled.s3_key,
              versionId: reconciled.s3_version_id,
              sha256: reconciled.content_hash,
              bucket: ""
            },
            record: reconciled,
            idempotent_replay: true
          };
        }
      }
    }

    const template = await this.index.getTemplateByGuid(input.template_guid);
    if (!template) {
      throw new RegistryError(`Unknown template_guid: ${input.template_guid}`, 404);
    }

    this.validator.validateProjection(input.projection);
    this.validator.validateConfigurationAgainstTemplateSchema(input.configuration, template.schema);

    const { guid } = await this.guidIssuer.issueGuid();
    const nowUtc = new Date().toISOString();
    const envelope: Record<string, unknown> = {
      guid,
      template_guid: input.template_guid,
      owner_guid: ownerGuid,
      configuration: input.configuration,
      projection: input.projection,
      content_hash: payloadHash,
      location: input.location,
      created_at_utc: nowUtc,
      idempotency_key: input.idempotency_key
    };
    this.validator.validateInstanceEnvelope(envelope);

    await this.index.insertPendingJournal({
      idempotency_key: input.idempotency_key,
      operation: "register_instance",
      guid,
      owner_guid: ownerGuid,
      payload_hash: payloadHash,
      envelope,
      status: "pending",
      created_at_utc: nowUtc,
      updated_at_utc: nowUtc
    });

    const receipt = await this.archive.putImmutableRecord("instances", guid, envelope);
    await this.index.markPendingArchived(input.idempotency_key, receipt.s3Key, receipt.versionId);

    const instanceRow: InstanceRow = {
      guid,
      template_guid: input.template_guid,
      owner_guid: ownerGuid,
      configuration: input.configuration,
      projection: input.projection,
      content_hash: receipt.sha256,
      location: input.location,
      idempotency_key: input.idempotency_key,
      s3_key: receipt.s3Key,
      s3_version_id: receipt.versionId,
      status: "complete",
      created_at_utc: nowUtc
    };

    const historyGuid = (await this.guidIssuer.issueGuid()).guid;
    const historyRow: HistoryRow = {
      guid: historyGuid,
      target_guid: guid,
      target_type: "instance",
      event_type: "REGISTERED",
      actor_guid: ownerGuid,
      request_key: input.idempotency_key,
      content_hash: receipt.sha256,
      s3_key: receipt.s3Key,
      s3_version_id: receipt.versionId,
      status: "complete",
      created_at_utc: nowUtc
    };
    await this.archive.putImmutableRecord("history", historyGuid, historyRow);
    await this.index.publishInstanceAndComplete(instanceRow, historyRow, input.idempotency_key);

    return { guid, status: "complete", receipt, record: instanceRow, idempotent_replay: false };
  }

  async getTemplate(ownerGuid: string, guid: string): Promise<TemplateRow> {
    const row = await this.index.getTemplateByGuid(guid);
    if (!row) {
      throw new RegistryError(`Template not found: ${guid}`, 404);
    }
    if (!row.is_root && row.owner_guid !== ownerGuid) {
      throw new RegistryError("Forbidden: caller does not own this Template", 403);
    }
    return row;
  }

  async getInstance(ownerGuid: string, guid: string): Promise<InstanceRow> {
    const row = await this.index.getInstanceByGuid(guid);
    if (!row) {
      throw new RegistryError(`Instance not found: ${guid}`, 404);
    }
    if (row.owner_guid !== ownerGuid) {
      throw new RegistryError("Forbidden: caller does not own this Instance", 403);
    }
    return row;
  }

  async listTemplates(ownerGuid: string, search?: string, limit?: number): Promise<TemplateRow[]> {
    return this.index.listTemplates({ ownerGuid, search, limit });
  }

  async listInstances(ownerGuid: string, templateGuid?: string, search?: string, limit?: number): Promise<InstanceRow[]> {
    return this.index.listInstances({ ownerGuid, templateGuid, search, limit });
  }

  async getHistory(ownerGuid: string, targetGuid: string): Promise<HistoryRow[]> {
    return this.index.listHistory({ ownerGuid, targetGuid });
  }

  private async reconcileSingle(pending: {
    idempotency_key: string;
    operation: "bootstrap" | "register_template" | "register_instance";
    guid: string;
    owner_guid: string;
    envelope: Record<string, unknown>;
    s3_key?: string;
    s3_version_id?: string;
  }): Promise<void> {
    if (!pending.s3_key || !pending.s3_version_id) {
      return;
    }
    const archived = await this.archive.getRecord<Record<string, unknown>>(pending.s3_key);
    const nowUtc = new Date().toISOString();
    const historyGuid = (await this.guidIssuer.issueGuid()).guid;

    if (pending.operation === "register_instance") {
      const existing = await this.index.getInstanceByGuid(pending.guid);
      if (existing) return;
      const env = archived.data;
      const row: InstanceRow = {
        guid: String(env.guid),
        template_guid: String(env.template_guid),
        owner_guid: String(env.owner_guid),
        configuration: env.configuration as Record<string, unknown>,
        projection: env.projection as Record<string, unknown>,
        content_hash: archived.sha256,
        location: String(env.location),
        idempotency_key: String(env.idempotency_key),
        s3_key: pending.s3_key,
        s3_version_id: pending.s3_version_id,
        status: "complete",
        created_at_utc: String(env.created_at_utc)
      };
      const hist: HistoryRow = {
        guid: historyGuid,
        target_guid: row.guid,
        target_type: "instance",
        event_type: "RECONCILED",
        actor_guid: row.owner_guid,
        request_key: row.idempotency_key,
        content_hash: archived.sha256,
        s3_key: pending.s3_key,
        s3_version_id: pending.s3_version_id,
        status: "complete",
        created_at_utc: nowUtc
      };
      await this.archive.putImmutableRecord("history", historyGuid, hist);
      await this.index.publishInstanceAndComplete(row, hist, pending.idempotency_key);
      return;
    }

    const existing = await this.index.getTemplateByGuid(pending.guid);
    if (existing) return;
    const env = archived.data;
    const row: TemplateRow = {
      guid: String(env.guid),
      owner_guid: String(env.owner_guid),
      parent_template_guid: (env.parent_template_guid as string | null) ?? null,
      name: String(env.name),
      schema: env.schema as Record<string, unknown>,
      template_json: env.template_json as Record<string, unknown>,
      source_uri: String(env.source_uri),
      content_hash: archived.sha256,
      idempotency_key: String(env.idempotency_key),
      is_root: Boolean(env.is_root),
      s3_key: pending.s3_key,
      s3_version_id: pending.s3_version_id,
      status: "complete",
      created_at_utc: String(env.created_at_utc)
    };
    const hist: HistoryRow = {
      guid: historyGuid,
      target_guid: row.guid,
      target_type: row.is_root ? "root" : "template",
      event_type: "RECONCILED",
      actor_guid: row.owner_guid,
      request_key: row.idempotency_key,
      content_hash: archived.sha256,
      s3_key: pending.s3_key,
      s3_version_id: pending.s3_version_id,
      status: "complete",
      created_at_utc: nowUtc
    };
    await this.archive.putImmutableRecord("history", historyGuid, hist);
    await this.index.publishTemplateAndComplete(row, hist, pending.idempotency_key);
  }

  async reconcilePending(): Promise<number> {
    const unfinished = await this.index.listUnfinishedPending();
    let count = 0;
    for (const item of unfinished) {
      if (item.status === "archived" && item.s3_key && item.s3_version_id) {
        await this.reconcileSingle(item);
        count++;
      }
    }
    return count;
  }

  async audit(): Promise<AuditReport> {
    const errors: string[] = [];
    const templates = await this.index.listAllTemplatesForAudit();
    const instances = await this.index.listAllInstancesForAudit();
    const history = await this.index.listAllHistoryForAudit();

    for (const t of templates) {
      try {
        const archived = await this.archive.getRecord<Record<string, unknown>>(t.s3_key);
        if (archived.sha256 !== t.content_hash) {
          errors.push(`Template hash mismatch for ${t.guid}`);
        }
        if (archived.data.owner_guid !== t.owner_guid) {
          errors.push(`Template owner mismatch for ${t.guid}`);
        }
      } catch (e) {
        errors.push(`Missing/unreadable S3 archive for Template ${t.guid}: ${(e as Error).message}`);
      }
    }

    for (const inst of instances) {
      try {
        const archived = await this.archive.getRecord<Record<string, unknown>>(inst.s3_key);
        if (archived.sha256 !== inst.content_hash) {
          errors.push(`Instance hash mismatch for ${inst.guid}`);
        }
        if (archived.data.owner_guid !== inst.owner_guid) {
          errors.push(`Instance owner mismatch for ${inst.guid}`);
        }
      } catch (e) {
        errors.push(`Missing/unreadable S3 archive for Instance ${inst.guid}: ${(e as Error).message}`);
      }
    }

    for (const h of history) {
      const key = `history/${h.guid}.json`;
      try {
        await this.archive.getRecord(key);
      } catch (e) {
        errors.push(`Missing/unreadable S3 archive for History ${h.guid}: ${(e as Error).message}`);
      }
    }

    return {
      ok: errors.length === 0,
      checked_templates: templates.length,
      checked_instances: instances.length,
      checked_history: history.length,
      errors
    };
  }

  async rebuild(): Promise<RebuildReport> {
    const rootKeys = await this.archive.listKeys("root/");
    const templateKeys = await this.archive.listKeys("templates/");
    const instanceKeys = await this.archive.listKeys("instances/");
    const historyKeys = await this.archive.listKeys("history/");

    const rootDocs: Array<{ key: string; versionId: string; sha256: string; data: Record<string, unknown> }> = [];
    const templateDocs: Array<{ key: string; versionId: string; sha256: string; data: Record<string, unknown> }> = [];

    for (const key of rootKeys) {
      const rec = await this.archive.getRecord<Record<string, unknown>>(key);
      this.validator.validateTemplateEnvelope(rec.data);
      rootDocs.push({ key, versionId: rec.versionId ?? "rebuilt", sha256: rec.sha256, data: rec.data });
    }

    for (const key of templateKeys) {
      const rec = await this.archive.getRecord<Record<string, unknown>>(key);
      this.validator.validateTemplateEnvelope(rec.data);
      templateDocs.push({ key, versionId: rec.versionId ?? "rebuilt", sha256: rec.sha256, data: rec.data });
    }

    // Topological sort: parent-before-child
    const insertedGuids = new Set<string>();
    const orderedTemplates: typeof templateDocs = [];
    for (const r of rootDocs) {
      insertedGuids.add(String(r.data.guid));
    }
    const remaining = [...templateDocs];
    while (remaining.length > 0) {
      let progressed = false;
      for (let i = 0; i < remaining.length; i++) {
        const parentGuid = remaining[i].data.parent_template_guid as string | null;
        if (!parentGuid || insertedGuids.has(parentGuid)) {
          const [item] = remaining.splice(i, 1);
          orderedTemplates.push(item);
          insertedGuids.add(String(item.data.guid));
          progressed = true;
          break;
        }
      }
      if (!progressed) {
        throw new RegistryError("Rebuild failed: orphan template without parent in S3 archive", 500);
      }
    }

    await this.index.clearIndexForRebuild();

    const publishTemplate = async (doc: { key: string; versionId: string; sha256: string; data: Record<string, unknown> }, isRoot: boolean) => {
      const row: TemplateRow = {
        guid: String(doc.data.guid),
        owner_guid: String(doc.data.owner_guid),
        parent_template_guid: (doc.data.parent_template_guid as string | null) ?? null,
        name: String(doc.data.name),
        schema: doc.data.schema as Record<string, unknown>,
        template_json: doc.data.template_json as Record<string, unknown>,
        source_uri: String(doc.data.source_uri),
        content_hash: doc.sha256,
        idempotency_key: String(doc.data.idempotency_key),
        is_root: isRoot,
        s3_key: doc.key,
        s3_version_id: doc.versionId,
        status: "complete",
        created_at_utc: String(doc.data.created_at_utc)
      };
      await this.index.insertPendingJournal({
        idempotency_key: row.idempotency_key,
        operation: isRoot ? "bootstrap" : "register_template",
        guid: row.guid,
        owner_guid: row.owner_guid,
        payload_hash: String(doc.data.content_hash),
        envelope: doc.data,
        s3_key: doc.key,
        s3_version_id: doc.versionId,
        status: "archived",
        created_at_utc: row.created_at_utc,
        updated_at_utc: new Date().toISOString()
      });
      // Insert template row directly without creating a new GUID
      await this.index.publishTemplateAndComplete(
        row,
        {
          guid: `rebuilt-${row.guid}`,
          target_guid: row.guid,
          target_type: isRoot ? "root" : "template",
          event_type: "REBUILT",
          actor_guid: row.owner_guid,
          request_key: row.idempotency_key,
          content_hash: doc.sha256,
          s3_key: doc.key,
          s3_version_id: doc.versionId,
          status: "complete",
          created_at_utc: new Date().toISOString()
        },
        row.idempotency_key
      );
    };

    for (const r of rootDocs) await publishTemplate(r, true);
    for (const t of orderedTemplates) await publishTemplate(t, false);

    let rebuiltInstances = 0;
    for (const key of instanceKeys) {
      const rec = await this.archive.getRecord<Record<string, unknown>>(key);
      this.validator.validateInstanceEnvelope(rec.data);
      const row: InstanceRow = {
        guid: String(rec.data.guid),
        template_guid: String(rec.data.template_guid),
        owner_guid: String(rec.data.owner_guid),
        configuration: rec.data.configuration as Record<string, unknown>,
        projection: rec.data.projection as Record<string, unknown>,
        content_hash: rec.sha256,
        location: String(rec.data.location),
        idempotency_key: String(rec.data.idempotency_key),
        s3_key: key,
        s3_version_id: rec.versionId ?? "rebuilt",
        status: "complete",
        created_at_utc: String(rec.data.created_at_utc)
      };
      await this.index.insertPendingJournal({
        idempotency_key: row.idempotency_key,
        operation: "register_instance",
        guid: row.guid,
        owner_guid: row.owner_guid,
        payload_hash: String(rec.data.content_hash),
        envelope: rec.data,
        s3_key: key,
        s3_version_id: row.s3_version_id,
        status: "archived",
        created_at_utc: row.created_at_utc,
        updated_at_utc: new Date().toISOString()
      });
      await this.index.publishInstanceAndComplete(
        row,
        {
          guid: `rebuilt-${row.guid}`,
          target_guid: row.guid,
          target_type: "instance",
          event_type: "REBUILT",
          actor_guid: row.owner_guid,
          request_key: row.idempotency_key,
          content_hash: rec.sha256,
          s3_key: key,
          s3_version_id: row.s3_version_id,
          status: "complete",
          created_at_utc: new Date().toISOString()
        },
        row.idempotency_key
      );
      rebuiltInstances++;
    }

    let rebuiltHistory = 0;
    for (const key of historyKeys) {
      const rec = await this.archive.getRecord<HistoryRow>(key);
      this.validator.validateHistoryEvent(rec.data);
      await this.index.appendHistory(rec.data);
      rebuiltHistory++;
    }

    return {
      rebuilt_root: rootDocs.length,
      rebuilt_templates: orderedTemplates.length,
      rebuilt_instances: rebuiltInstances,
      rebuilt_history: rebuiltHistory
    };
  }
}
