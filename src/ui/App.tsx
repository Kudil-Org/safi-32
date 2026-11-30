import React, { useState, useEffect } from "react";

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

export function App() {
  const [token, setToken] = useState("");
  const [tab, setTab] = useState<Tab>("templates");
  const [search, setSearch] = useState("");
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [instances, setInstances] = useState<InstanceRecord[]>([]);
  const [history, setHistory] = useState<HistoryRecord[]>([]);
  const [historyTarget, setHistoryTarget] = useState("");
  const [selectedJson, setSelectedJson] = useState<unknown>(null);
  const [statusMsg, setStatusMsg] = useState("");

  // assistant-ui / MCP conversational command box
  const [mcpTool, setMcpTool] = useState("list_templates");
  const [mcpArgsText, setMcpArgsText] = useState("{}");
  const [mcpMessages, setMcpMessages] = useState<Array<{ role: "user" | "assistant"; text: string }>>([]);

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

  async function refresh() {
    if (!token) return;
    try {
      setStatusMsg("Loading...");
      if (tab === "templates") {
        const data = await apiFetch(`/api/templates${search ? `?search=${encodeURIComponent(search)}` : ""}`);
        setTemplates(data.items ?? []);
      } else if (tab === "instances") {
        const data = await apiFetch(`/api/instances${search ? `?search=${encodeURIComponent(search)}` : ""}`);
        setInstances(data.items ?? []);
      } else if (tab === "history" && historyTarget) {
        const data = await apiFetch(`/api/history/${encodeURIComponent(historyTarget)}`);
        setHistory(data.items ?? []);
      }
      setStatusMsg("");
    } catch (err) {
      setStatusMsg(`Error: ${(err as Error).message}`);
    }
  }

  useEffect(() => {
    fetch("/api/demo-info")
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => {
        if (info?.demo && info?.token && !token) {
          setToken(info.token);
        }
      })
      .catch(() => {});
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

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 420px", minHeight: "100vh" }}>
      <main style={{ padding: "20px", borderRight: "1px solid #334155" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 20 }}>SAFI Root Template Registry Explorer</h1>
            <small style={{ color: "#94a3b8" }}>SOW 032 • Immutable S3 Archive + Supabase Operational Index</small>
          </div>
          <input
            type="password"
            placeholder="Bearer Auth Token"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #475569", background: "#1e293b", color: "#fff", width: 240 }}
          />
        </header>

        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          {(["templates", "instances", "history"] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              style={{
                padding: "8px 14px",
                borderRadius: 6,
                border: "none",
                cursor: "pointer",
                background: tab === t ? "#2563eb" : "#1e293b",
                color: "#fff",
                textTransform: "capitalize"
              }}
            >
              {t}
            </button>
          ))}
          {tab === "history" ? (
            <input
              placeholder="Target GUID for History"
              value={historyTarget}
              onChange={(e) => setHistoryTarget(e.target.value)}
              style={{ flex: 1, padding: "8px 10px", borderRadius: 6, border: "1px solid #475569", background: "#1e293b", color: "#fff" }}
            />
          ) : (
            <input
              placeholder={`Search ${tab}...`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: 1, padding: "8px 10px", borderRadius: 6, border: "1px solid #475569", background: "#1e293b", color: "#fff" }}
            />
          )}
          <button onClick={refresh} style={{ padding: "8px 14px", borderRadius: 6, border: "1px solid #475569", background: "#0f172a", color: "#fff", cursor: "pointer" }}>
            Refresh
          </button>
        </div>

        {statusMsg && <p style={{ color: "#facc15" }}>{statusMsg}</p>}

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <section style={{ background: "#1e293b", padding: 12, borderRadius: 8, maxHeight: "75vh", overflow: "auto" }}>
            {tab === "templates" &&
              templates.map((t) => (
                <div
                  key={t.guid}
                  onClick={() => setSelectedJson(t)}
                  style={{ padding: 10, borderBottom: "1px solid #334155", cursor: "pointer" }}
                >
                  <div style={{ fontWeight: 600 }}>
                    {t.name} {t.is_root ? "(ROOT)" : ""}
                  </div>
                  <div style={{ fontSize: 12, color: "#94a3b8" }}>GUID: {t.guid}</div>
                  <div style={{ fontSize: 12, color: "#94a3b8" }}>
                    Parent: {t.parent_template_guid ?? "none"} • S3: {t.s3_key} (v: {t.s3_version_id})
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setHistoryTarget(t.guid);
                      setTab("history");
                    }}
                    style={{ marginTop: 4, fontSize: 11, background: "transparent", color: "#60a5fa", border: "none", padding: 0, cursor: "pointer" }}
                  >
                    View Provenance & History →
                  </button>
                </div>
              ))}

            {tab === "instances" &&
              instances.map((inst) => (
                <div
                  key={inst.guid}
                  onClick={() => setSelectedJson(inst)}
                  style={{ padding: 10, borderBottom: "1px solid #334155", cursor: "pointer" }}
                >
                  <div style={{ fontWeight: 600 }}>{inst.location}</div>
                  <div style={{ fontSize: 12, color: "#94a3b8" }}>GUID: {inst.guid}</div>
                  <div style={{ fontSize: 12, color: "#94a3b8" }}>
                    Template: {inst.template_guid} • S3: {inst.s3_key} (v: {inst.s3_version_id})
                  </div>
                </div>
              ))}

            {tab === "history" &&
              history.map((h) => (
                <div
                  key={h.guid}
                  onClick={() => setSelectedJson(h)}
                  style={{ padding: 10, borderBottom: "1px solid #334155", cursor: "pointer" }}
                >
                  <div style={{ fontWeight: 600 }}>
                    {h.event_type} ({h.status})
                  </div>
                  <div style={{ fontSize: 12, color: "#94a3b8" }}>
                    Event: {h.guid} • At: {h.created_at_utc}
                  </div>
                </div>
              ))}
          </section>

          <section style={{ background: "#020617", padding: 12, borderRadius: 8, maxHeight: "75vh", overflow: "auto" }}>
            <h3 style={{ marginTop: 0, fontSize: 14, color: "#94a3b8" }}>JSON & Provenance Inspector</h3>
            <pre style={{ fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {selectedJson ? JSON.stringify(selectedJson, null, 2) : "Select a record to inspect canonical JSON and S3 provenance."}
            </pre>
          </section>
        </div>
      </main>

      <aside style={{ padding: 16, display: "flex", flexDirection: "column", background: "#0b1120" }}>
        <h2 style={{ margin: "0 0 8px 0", fontSize: 16 }}>Registry Expert (assistant-ui / MCP)</h2>
        <small style={{ color: "#94a3b8", marginBottom: 12 }}>
          Invokes backend-validated MCP tools at <code>/mcp</code>. No direct privileged browser writes.
        </small>

        <div style={{ flex: 1, overflow: "auto", background: "#020617", padding: 10, borderRadius: 8, marginBottom: 12 }}>
          {mcpMessages.map((m, idx) => (
            <div key={idx} style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: m.role === "user" ? "#60a5fa" : "#34d399" }}>
                {m.role.toUpperCase()}
              </div>
              <pre style={{ margin: "4px 0 0 0", fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{m.text}</pre>
            </div>
          ))}
        </div>

        <form onSubmit={invokeMcpTool} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <select
            value={mcpTool}
            onChange={(e) => setMcpTool(e.target.value)}
            style={{ padding: 8, borderRadius: 6, background: "#1e293b", color: "#fff", border: "1px solid #475569" }}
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
            placeholder='{"search": ""}'
            style={{ padding: 8, borderRadius: 6, background: "#1e293b", color: "#fff", border: "1px solid #475569", fontFamily: "monospace", fontSize: 12 }}
          />
          <button type="submit" style={{ padding: 10, borderRadius: 6, background: "#2563eb", color: "#fff", border: "none", cursor: "pointer", fontWeight: 600 }}>
            Invoke MCP Tool
          </button>
        </form>
      </aside>
    </div>
  );
}
