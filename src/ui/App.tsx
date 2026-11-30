import React, { useState, useEffect } from "react";
import { ShieldCheck, Database, Box, History, Terminal, Copy, Check, RefreshCw, Sparkles, Lock } from "lucide-react";

type Tab = "templates" | "instances" | "history";

interface TemplateRecord {
  guid: string;
  owner_guid: string;
  parent_template_guid: string | null;
  name: string;
  source_uri: string;
  content_hash: string;
  s3_key: string;
  s3_version_id: string;
  is_root: boolean;
  created_at_utc: string;
  schema: Record<string, unknown>;
  template_json: Record<string, unknown>;
}

interface InstanceRecord {
  guid: string;
  template_guid: string;
  owner_guid: string;
  location: string;
  content_hash: string;
  s3_key: string;
  s3_version_id: string;
  created_at_utc: string;
  configuration: Record<string, unknown>;
  projection: Record<string, unknown>;
}

interface HistoryRecord {
  guid: string;
  target_guid: string;
  target_type: string;
  event_type: string;
  actor_guid: string;
  request_key: string;
  content_hash: string;
  s3_key?: string;
  s3_version_id?: string;
  status: string;
  created_at_utc: string;
}

const cardStyle: React.CSSProperties = {
  background: "rgba(15, 23, 42, 0.78)",
  border: "1px solid rgba(148, 163, 184, 0.16)",
  borderRadius: 12,
  backdropFilter: "blur(12px)"
};

export function App() {
  const [token, setToken] = useState("");
  const [isDemo, setIsDemo] = useState(false);
  const [hwm, setHwm] = useState<string>("—");
  const [tab, setTab] = useState<Tab>("templates");
  const [search, setSearch] = useState("");
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [instances, setInstances] = useState<InstanceRecord[]>([]);
  const [history, setHistory] = useState<HistoryRecord[]>([]);
  const [historyTarget, setHistoryTarget] = useState("");
  const [selectedJson, setSelectedJson] = useState<unknown>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState("");

  const [mcpTool, setMcpTool] = useState("list_templates");
  const [mcpArgsText, setMcpArgsText] = useState("{}");
  const [mcpMessages, setMcpMessages] = useState<Array<{ role: "user" | "assistant"; text: string }>>([
    {
      role: "assistant",
      text: "Ready. Pick a quick preset below or invoke any SOW 032 MCP tool against /mcp."
    }
  ]);

  async function apiFetch(path: string, init?: RequestInit) {
    const res = await fetch(path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers ?? {})
      }
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error ?? `HTTP ${res.status}`);
    }
    return data;
  }

  function copyText(text: string, id: string) {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  }

  async function refreshHealth() {
    try {
      const res = await fetch("/health");
      if (res.ok) {
        const data = await res.json();
        setHwm(data.guid_high_water_mark ?? "—");
      }
    } catch {
      // ignore
    }
  }

  async function refresh() {
    if (!token) return;
    try {
      setStatusMsg("Syncing...");
      const [tData, iData] = await Promise.all([
        apiFetch(`/api/templates${tab === "templates" && search ? `?search=${encodeURIComponent(search)}` : ""}`),
        apiFetch(`/api/instances${tab === "instances" && search ? `?search=${encodeURIComponent(search)}` : ""}`)
      ]);
      setTemplates(tData.items ?? []);
      setInstances(iData.items ?? []);
      if (tab === "history" && historyTarget) {
        const hData = await apiFetch(`/api/history/${encodeURIComponent(historyTarget)}`);
        setHistory(hData.items ?? []);
      }
      await refreshHealth();
      setStatusMsg("");
    } catch (err) {
      setStatusMsg(`Error: ${(err as Error).message}`);
    }
  }

  useEffect(() => {
    fetch("/api/demo-info")
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => {
        if (info?.demo && info?.token) {
          setIsDemo(true);
          if (!token) setToken(info.token);
        }
      })
      .catch(() => {});
    refreshHealth();
  }, []);

  useEffect(() => {
    refresh();
  }, [tab, token]);

  async function invokeMcpTool(e: React.FormEvent) {
    e.preventDefault();
    try {
      const parsedArgs = JSON.parse(mcpArgsText || "{}");
      setMcpMessages((prev) => [...prev, { role: "user", text: `${mcpTool}(${JSON.stringify(parsedArgs)})` }]);
      const rpcBody = {
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: { name: mcpTool, arguments: parsedArgs }
      };
      const res = await apiFetch("/mcp", {
        method: "POST",
        body: JSON.stringify(rpcBody)
      });
      setMcpMessages((prev) => [...prev, { role: "assistant", text: JSON.stringify(res, null, 2) }]);
      refresh();
    } catch (err) {
      setMcpMessages((prev) => [...prev, { role: "assistant", text: `Error: ${(err as Error).message}` }]);
    }
  }

  function applyPreset(tool: string, args: Record<string, unknown>) {
    setMcpTool(tool);
    setMcpArgsText(JSON.stringify(args, null, 2));
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 440px", minHeight: "100vh" }}>
      <main style={{ padding: "24px 28px", borderRight: "1px solid rgba(148, 163, 184, 0.14)", display: "flex", flexDirection: "column", gap: 18 }}>
        {/* Top Header */}
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ width: 40, height: 40, borderRadius: 10, background: "linear-gradient(135deg, #3b82f6, #06b6d4)", display: "grid", placeItems: "center", boxShadow: "0 0 24px rgba(59, 130, 246, 0.35)" }}>
              <ShieldCheck size={22} color="#fff" />
            </div>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, letterSpacing: "-0.02em" }}>SAFI Root Template Registry</h1>
                <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 999, background: isDemo ? "rgba(16, 185, 129, 0.16)" : "rgba(59, 130, 246, 0.16)", color: isDemo ? "#34d399" : "#60a5fa", border: `1px solid ${isDemo ? "rgba(52, 211, 153, 0.3)" : "rgba(96, 165, 250, 0.3)"}` }}>
                  {isDemo ? "DEMO MODE" : "LIVE"}
                </span>
              </div>
              <small style={{ color: "#94a3b8" }}>SOW 032 • SOW 022 UUIDv8 • S3 Object Lock Archive • Supabase Index</small>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Lock size={14} color="#94a3b8" />
            <input
              type="password"
              placeholder="Bearer Auth Token"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid rgba(148, 163, 184, 0.25)", background: "rgba(15, 23, 42, 0.9)", color: "#fff", width: 220, fontSize: 13 }}
            />
          </div>
        </header>

        {/* KPI Summary Strip */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12 }}>
          {[
            { label: "Templates", value: templates.length, icon: <Database size={16} color="#60a5fa" /> },
            { label: "Instances", value: instances.length, icon: <Box size={16} color="#34d399" /> },
            { label: "History Events", value: history.length, icon: <History size={16} color="#c084fc" /> },
            { label: "UUIDv8 Counter HWM", value: hwm, icon: <Sparkles size={16} color="#fbbf24" /> }
          ].map((stat) => (
            <div key={stat.label} style={{ ...cardStyle, padding: "12px 14px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontSize: 11, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em" }}>{stat.label}</div>
                <div style={{ fontSize: 20, fontWeight: 700, marginTop: 2 }}>{stat.value}</div>
              </div>
              <div style={{ padding: 8, borderRadius: 8, background: "rgba(30, 41, 59, 0.8)" }}>{stat.icon}</div>
            </div>
          ))}
        </div>

        {/* Navigation & Search */}
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {(["templates", "instances", "history"] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              style={{
                padding: "9px 16px",
                borderRadius: 8,
                border: tab === t ? "1px solid rgba(96, 165, 250, 0.5)" : "1px solid rgba(148, 163, 184, 0.16)",
                cursor: "pointer",
                background: tab === t ? "linear-gradient(135deg, #2563eb, #1d4ed8)" : "rgba(15, 23, 42, 0.7)",
                color: "#fff",
                fontWeight: 600,
                fontSize: 13,
                textTransform: "capitalize"
              }}
            >
              {t}
            </button>
          ))}
          {tab === "history" ? (
            <input
              placeholder="Paste Target GUID to inspect History..."
              value={historyTarget}
              onChange={(e) => setHistoryTarget(e.target.value)}
              style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: "1px solid rgba(148, 163, 184, 0.2)", background: "rgba(15, 23, 42, 0.85)", color: "#fff", fontSize: 13 }}
            />
          ) : (
            <input
              placeholder={`Filter ${tab}...`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: "1px solid rgba(148, 163, 184, 0.2)", background: "rgba(15, 23, 42, 0.85)", color: "#fff", fontSize: 13 }}
            />
          )}
          <button
            onClick={refresh}
            style={{ padding: "9px 14px", borderRadius: 8, border: "1px solid rgba(148, 163, 184, 0.2)", background: "rgba(15, 23, 42, 0.85)", color: "#e2e8f0", cursor: "pointer", display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>

        {statusMsg && <div style={{ fontSize: 13, color: "#fbbf24" }}>{statusMsg}</div>}

        {/* Split Explorer + JSON Inspector */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, flex: 1, minHeight: 0 }}>
          <section style={{ ...cardStyle, padding: 12, maxHeight: "62vh", overflow: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
            {tab === "templates" &&
              templates.map((t) => (
                <div
                  key={t.guid}
                  onClick={() => setSelectedJson(t)}
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    background: "rgba(30, 41, 59, 0.55)",
                    border: "1px solid rgba(148, 163, 184, 0.12)",
                    cursor: "pointer"
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>{t.name}</span>
                    <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 999, background: t.is_root ? "rgba(251, 191, 36, 0.18)" : "rgba(96, 165, 250, 0.16)", color: t.is_root ? "#fbbf24" : "#60a5fa" }}>
                      {t.is_root ? "ROOT" : "TEMPLATE"}
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: "#94a3b8", fontFamily: "monospace", marginTop: 4, display: "flex", alignItems: "center", gap: 6 }}>
                    {t.guid}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        copyText(t.guid, t.guid);
                      }}
                      title="Copy GUID"
                      style={{ background: "none", border: "none", color: "#94a3b8", cursor: "pointer", padding: 0 }}
                    >
                      {copiedId === t.guid ? <Check size={12} color="#34d399" /> : <Copy size={12} />}
                    </button>
                  </div>
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 4 }}>
                    S3: {t.s3_key} • Version: {t.s3_version_id}
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setHistoryTarget(t.guid);
                      setTab("history");
                    }}
                    style={{ marginTop: 6, fontSize: 11, background: "transparent", color: "#38bdf8", border: "none", padding: 0, cursor: "pointer", fontWeight: 600 }}
                  >
                    Trace Provenance & History →
                  </button>
                </div>
              ))}

            {tab === "instances" &&
              instances.map((inst) => (
                <div
                  key={inst.guid}
                  onClick={() => setSelectedJson(inst)}
                  style={{ padding: 12, borderRadius: 8, background: "rgba(30, 41, 59, 0.55)", border: "1px solid rgba(148, 163, 184, 0.12)", cursor: "pointer" }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>{inst.location}</span>
                    <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 999, background: "rgba(52, 211, 153, 0.16)", color: "#34d399" }}>INSTANCE</span>
                  </div>
                  <div style={{ fontSize: 11, color: "#94a3b8", fontFamily: "monospace", marginTop: 4 }}>{inst.guid}</div>
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 4 }}>
                    Template: {inst.template_guid} • v: {inst.s3_version_id}
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setHistoryTarget(inst.guid);
                      setTab("history");
                    }}
                    style={{ marginTop: 6, fontSize: 11, background: "transparent", color: "#38bdf8", border: "none", padding: 0, cursor: "pointer", fontWeight: 600 }}
                  >
                    Trace Provenance & History →
                  </button>
                </div>
              ))}

            {tab === "history" &&
              (history.length > 0 ? (
                history.map((h) => (
                  <div
                    key={h.guid}
                    onClick={() => setSelectedJson(h)}
                    style={{ padding: 12, borderRadius: 8, background: "rgba(30, 41, 59, 0.55)", border: "1px solid rgba(148, 163, 184, 0.12)", cursor: "pointer" }}
                  >
                    <div style={{ fontWeight: 600, fontSize: 13 }}>
                      {h.event_type} <span style={{ color: "#34d399" }}>({h.status})</span>
                    </div>
                    <div style={{ fontSize: 11, color: "#94a3b8", fontFamily: "monospace", marginTop: 4 }}>{h.guid}</div>
                    <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>{h.created_at_utc}</div>
                  </div>
                ))
              ) : (
                <div style={{ padding: 20, textAlign: "center", color: "#64748b", fontSize: 13 }}>
                  Select a Template or Instance and click “Trace Provenance & History”.
                </div>
              ))}
          </section>

          <section style={{ ...cardStyle, background: "rgba(2, 6, 23, 0.85)", padding: 14, maxHeight: "62vh", overflow: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                Canonical JSON & S3 Provenance
              </span>
              {selectedJson !== null && (
                <button
                  onClick={() => copyText(JSON.stringify(selectedJson, null, 2), "json-view")}
                  style={{ fontSize: 11, padding: "4px 8px", borderRadius: 6, background: "#1e293b", color: "#cbd5e1", border: "1px solid #334155", cursor: "pointer", display: "flex", alignItems: "center", gap: 4 }}
                >
                  {copiedId === "json-view" ? <Check size={12} color="#34d399" /> : <Copy size={12} />} Copy JSON
                </button>
              )}
            </div>
            <pre style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: "#cbd5e1", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {selectedJson ? JSON.stringify(selectedJson, null, 2) : "Click any record on the left to inspect its immutable envelope, SHA-256 hash, and S3 Object Lock receipt."}
            </pre>
          </section>
        </div>
      </main>

      {/* Right Side: Registry Expert (MCP) */}
      <aside style={{ padding: 20, display: "flex", flexDirection: "column", background: "rgba(7, 11, 20, 0.92)", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Terminal size={18} color="#38bdf8" />
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Registry Expert (MCP)</h2>
        </div>
        <small style={{ color: "#94a3b8", lineHeight: 1.4 }}>
          Executes authenticated Streamable HTTP tools via <code style={{ color: "#38bdf8" }}>/mcp</code>. Server validates Ajv 2020-12 schemas and archives to S3 first.
        </small>

        {/* Quick Presets */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          <button type="button" onClick={() => applyPreset("list_templates", {})} style={{ fontSize: 11, padding: "4px 8px", borderRadius: 6, background: "#1e293b", color: "#93c5fd", border: "1px solid #334155", cursor: "pointer" }}>
            list_templates
          </button>
          <button type="button" onClick={() => applyPreset("list_instances", {})} style={{ fontSize: 11, padding: "4px 8px", borderRadius: 6, background: "#1e293b", color: "#6ee7b7", border: "1px solid #334155", cursor: "pointer" }}>
            list_instances
          </button>
          <button
            type="button"
            onClick={() =>
              applyPreset("register_template", {
                parent_template_guid: templates[0]?.guid ?? "<root-guid>",
                name: "demo-webhook-template",
                source_uri: "https://safi.local/templates/webhook-v1",
                idempotency_key: `demo-tmpl-${Date.now()}`,
                schema: {
                  $schema: "https://json-schema.org/draft/2020-12/schema",
                  type: "object",
                  required: ["endpoint_url"],
                  properties: { endpoint_url: { type: "string", format: "uri" } },
                  additionalProperties: false
                },
                template_json: { kind: "webhook" }
              })
            }
            style={{ fontSize: 11, padding: "4px 8px", borderRadius: 6, background: "#1e293b", color: "#fcd34d", border: "1px solid #334155", cursor: "pointer" }}
          >
            + New Template Preset
          </button>
        </div>

        <div style={{ flex: 1, overflow: "auto", background: "#020617", border: "1px solid rgba(148, 163, 184, 0.15)", padding: 12, borderRadius: 10 }}>
          {mcpMessages.map((m, idx) => (
            <div key={idx} style={{ marginBottom: 12, paddingBottom: 10, borderBottom: "1px solid rgba(30, 41, 59, 0.6)" }}>
              <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.06em", color: m.role === "user" ? "#60a5fa" : "#34d399" }}>
                {m.role === "user" ? "MCP CALL" : "REGISTRY RESPONSE"}
              </div>
              <pre style={{ margin: "4px 0 0 0", fontSize: 12, color: "#cbd5e1", whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "ui-monospace, monospace" }}>{m.text}</pre>
            </div>
          ))}
        </div>

        <form onSubmit={invokeMcpTool} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <select
            value={mcpTool}
            onChange={(e) => setMcpTool(e.target.value)}
            style={{ padding: "9px 10px", borderRadius: 8, background: "#1e293b", color: "#fff", border: "1px solid #334155", fontSize: 13 }}
          >
            <option value="list_templates">list_templates</option>
            <option value="list_instances">list_instances</option>
            <option value="get_template">get_template</option>
            <option value="get_instance">get_instance</option>
            <option value="get_history">get_history</option>
            <option value="register_template">register_template</option>
            <option value="register_instance">register_instance</option>
          </select>
          <textarea
            rows={5}
            value={mcpArgsText}
            onChange={(e) => setMcpArgsText(e.target.value)}
            style={{ padding: 10, borderRadius: 8, background: "#0f172a", color: "#e2e8f0", border: "1px solid #334155", fontFamily: "ui-monospace, monospace", fontSize: 12 }}
          />
          <button
            type="submit"
            style={{
              padding: "11px 14px",
              borderRadius: 8,
              background: "linear-gradient(135deg, #2563eb, #0284c7)",
              color: "#fff",
              border: "none",
              cursor: "pointer",
              fontWeight: 600,
              fontSize: 13
            }}
          >
            Invoke MCP Tool
          </button>
        </form>
      </aside>
    </div>
  );
}
