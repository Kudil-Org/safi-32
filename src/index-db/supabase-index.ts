import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface TemplateRow {
  guid: string;
  owner_guid: string;
  parent_template_guid: string | null;
  name: string;
  schema: Record<string, unknown>;
  template_json: Record<string, unknown>;
  source_uri: string;
  content_hash: string;
  idempotency_key: string;
  is_root: boolean;
  s3_key: string;
  s3_version_id: string;
  status: "complete";
  created_at_utc: string;
}

export interface InstanceRow {
  guid: string;
  template_guid: string;
  owner_guid: string;
  configuration: Record<string, unknown>;
  projection: Record<string, unknown>;
  content_hash: string;
  location: string;
  idempotency_key: string;
  s3_key: string;
  s3_version_id: string;
  status: "complete";
  created_at_utc: string;
}

export interface HistoryRow {
  guid: string;
  target_guid: string;
  target_type: "root" | "template" | "instance";
  event_type: "BOOTSTRAPPED" | "REGISTERED" | "ARCHIVED" | "PUBLISHED" | "RECONCILED" | "REBUILT" | "FAILED";
  actor_guid: string;
  request_key: string;
  content_hash: string;
  s3_key?: string;
  s3_version_id?: string;
  status: "pending" | "complete" | "failed";
  detail?: Record<string, unknown>;
  created_at_utc: string;
}

export interface PendingJournalRow {
  idempotency_key: string;
  operation: "bootstrap" | "register_template" | "register_instance";
  guid: string;
  owner_guid: string;
  payload_hash: string;
  envelope: Record<string, unknown>;
  s3_key?: string;
  s3_version_id?: string;
  status: "pending" | "archived" | "complete" | "failed";
  created_at_utc: string;
  updated_at_utc: string;
}

export interface IndexStorePort {
  getRootTemplate(): Promise<TemplateRow | null>;
  getTemplateByGuid(guid: string): Promise<TemplateRow | null>;
  getInstanceByGuid(guid: string): Promise<InstanceRow | null>;
  listTemplates(opts: { ownerGuid: string; search?: string; limit?: number }): Promise<TemplateRow[]>;
  listInstances(opts: { ownerGuid: string; templateGuid?: string; search?: string; limit?: number }): Promise<InstanceRow[]>;
  listHistory(opts: { ownerGuid: string; targetGuid: string }): Promise<HistoryRow[]>;
  getPendingByKey(idempotencyKey: string): Promise<PendingJournalRow | null>;
  listUnfinishedPending(): Promise<PendingJournalRow[]>;
  insertPendingJournal(row: PendingJournalRow): Promise<void>;
  markPendingArchived(idempotencyKey: string, s3Key: string, s3VersionId: string): Promise<void>;
  publishTemplateAndComplete(template: TemplateRow, history: HistoryRow, idempotencyKey: string): Promise<void>;
  publishInstanceAndComplete(instance: InstanceRow, history: HistoryRow, idempotencyKey: string): Promise<void>;
  appendHistory(history: HistoryRow): Promise<void>;
  clearIndexForRebuild(): Promise<void>;
  listAllTemplatesForAudit(): Promise<TemplateRow[]>;
  listAllInstancesForAudit(): Promise<InstanceRow[]>;
  listAllHistoryForAudit(): Promise<HistoryRow[]>;
  resolveOwnerFromAuthToken(token: string): Promise<string | null>;
}

/**
 * Supabase Postgres operational index using service_role for server-side writes.
 * Direct browser writes are blocked by RLS.
 */
export class SupabaseIndexStore implements IndexStorePort {
  private readonly serviceClient: SupabaseClient;
  private readonly authClient: SupabaseClient;

  constructor(opts: { url: string; anonKey: string; serviceRoleKey: string }) {
    this.serviceClient = createClient(opts.url, opts.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    this.authClient = createClient(opts.url, opts.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }

  async resolveOwnerFromAuthToken(token: string): Promise<string | null> {
    const { data, error } = await this.authClient.auth.getUser(token);
    if (error || !data.user) return null;

    const { data: mapping } = await this.serviceClient
      .from("identity_mappings")
      .select("owner_guid")
      .eq("auth_user_id", data.user.id)
      .maybeSingle();

    return mapping?.owner_guid ?? data.user.id;
  }

  async getRootTemplate(): Promise<TemplateRow | null> {
    const { data, error } = await this.serviceClient
      .from("templates")
      .select("*")
      .eq("is_root", true)
      .maybeSingle();
    if (error) throw error;
    return data as TemplateRow | null;
  }

  async getTemplateByGuid(guid: string): Promise<TemplateRow | null> {
    const { data, error } = await this.serviceClient
      .from("templates")
      .select("*")
      .eq("guid", guid)
      .maybeSingle();
    if (error) throw error;
    return data as TemplateRow | null;
  }

  async getInstanceByGuid(guid: string): Promise<InstanceRow | null> {
    const { data, error } = await this.serviceClient
      .from("instances")
      .select("*")
      .eq("guid", guid)
      .maybeSingle();
    if (error) throw error;
    return data as InstanceRow | null;
  }

  async listTemplates(opts: { ownerGuid: string; search?: string; limit?: number }): Promise<TemplateRow[]> {
    let query = this.serviceClient
      .from("templates")
      .select("*")
      .or(`owner_guid.eq.${opts.ownerGuid},is_root.eq.true`)
      .order("created_at_utc", { ascending: false })
      .limit(opts.limit ?? 50);

    if (opts.search) {
      query = query.ilike("name", `%${opts.search}%`);
    }
    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as TemplateRow[];
  }

  async listInstances(opts: { ownerGuid: string; templateGuid?: string; search?: string; limit?: number }): Promise<InstanceRow[]> {
    let query = this.serviceClient
      .from("instances")
      .select("*")
      .eq("owner_guid", opts.ownerGuid)
      .order("created_at_utc", { ascending: false })
      .limit(opts.limit ?? 50);

    if (opts.templateGuid) {
      query = query.eq("template_guid", opts.templateGuid);
    }
    if (opts.search) {
      query = query.ilike("location", `%${opts.search}%`);
    }
    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as InstanceRow[];
  }

  async listHistory(opts: { ownerGuid: string; targetGuid: string }): Promise<HistoryRow[]> {
    const { data, error } = await this.serviceClient
      .from("history")
      .select("*")
      .eq("target_guid", opts.targetGuid)
      .eq("actor_guid", opts.ownerGuid)
      .order("created_at_utc", { ascending: true });
    if (error) throw error;
    return (data ?? []) as HistoryRow[];
  }

  async getPendingByKey(idempotencyKey: string): Promise<PendingJournalRow | null> {
    const { data, error } = await this.serviceClient
      .from("pending_journal")
      .select("*")
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (error) throw error;
    return data as PendingJournalRow | null;
  }

  async listUnfinishedPending(): Promise<PendingJournalRow[]> {
    const { data, error } = await this.serviceClient
      .from("pending_journal")
      .select("*")
      .in("status", ["pending", "archived"])
      .order("created_at_utc", { ascending: true });
    if (error) throw error;
    return (data ?? []) as PendingJournalRow[];
  }

  async insertPendingJournal(row: PendingJournalRow): Promise<void> {
    const { error } = await this.serviceClient.from("pending_journal").insert(row);
    if (error) throw error;
  }

  async markPendingArchived(idempotencyKey: string, s3Key: string, s3VersionId: string): Promise<void> {
    const { error } = await this.serviceClient
      .from("pending_journal")
      .update({
        s3_key: s3Key,
        s3_version_id: s3VersionId,
        status: "archived",
        updated_at_utc: new Date().toISOString()
      })
      .eq("idempotency_key", idempotencyKey);
    if (error) throw error;
  }

  async publishTemplateAndComplete(template: TemplateRow, history: HistoryRow, idempotencyKey: string): Promise<void> {
    const { error: tErr } = await this.serviceClient.from("templates").insert(template);
    if (tErr) throw tErr;

    const { error: hErr } = await this.serviceClient.from("history").insert(history);
    if (hErr) throw hErr;

    const { error: pErr } = await this.serviceClient
      .from("pending_journal")
      .update({ status: "complete", updated_at_utc: new Date().toISOString() })
      .eq("idempotency_key", idempotencyKey);
    if (pErr) throw pErr;
  }

  async publishInstanceAndComplete(instance: InstanceRow, history: HistoryRow, idempotencyKey: string): Promise<void> {
    const { error: iErr } = await this.serviceClient.from("instances").insert(instance);
    if (iErr) throw iErr;

    const { error: hErr } = await this.serviceClient.from("history").insert(history);
    if (hErr) throw hErr;

    const { error: pErr } = await this.serviceClient
      .from("pending_journal")
      .update({ status: "complete", updated_at_utc: new Date().toISOString() })
      .eq("idempotency_key", idempotencyKey);
    if (pErr) throw pErr;
  }

  async appendHistory(history: HistoryRow): Promise<void> {
    const { error } = await this.serviceClient.from("history").insert(history);
    if (error) throw error;
  }

  async clearIndexForRebuild(): Promise<void> {
    await this.serviceClient.from("history").delete().neq("guid", "");
    await this.serviceClient.from("instances").delete().neq("guid", "");
    await this.serviceClient.from("templates").delete().neq("guid", "");
    await this.serviceClient.from("pending_journal").delete().neq("idempotency_key", "");
  }

  async listAllTemplatesForAudit(): Promise<TemplateRow[]> {
    const { data, error } = await this.serviceClient.from("templates").select("*");
    if (error) throw error;
    return (data ?? []) as TemplateRow[];
  }

  async listAllInstancesForAudit(): Promise<InstanceRow[]> {
    const { data, error } = await this.serviceClient.from("instances").select("*");
    if (error) throw error;
    return (data ?? []) as InstanceRow[];
  }

  async listAllHistoryForAudit(): Promise<HistoryRow[]> {
    const { data, error } = await this.serviceClient.from("history").select("*");
    if (error) throw error;
    return (data ?? []) as HistoryRow[];
  }
}
