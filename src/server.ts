import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { resolve, extname } from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { loadConfig } from "./config.js";
import { DynamoGuidAuthority } from "./guid/dynamo-counter.js";
import { S3ArchiveStore } from "./archive/s3-archive.js";
import { SupabaseIndexStore } from "./index-db/supabase-index.js";
import { RegistryValidator } from "./validation/ajv-validator.js";
import { RegistryService, RegistryError } from "./registry/registry-service.js";
import { createRegistryMcpServer } from "./mcp/mcp-server.js";
import { DemoGuidAuthority, DemoS3Archive, DemoIndexStore } from "./demo/in-memory-adapters.js";

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json)
  });
  res.end(json);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

export function startServer(): RegistryService {
  const isDemo = process.env.DEMO_MODE === "true";
  const port = Number.parseInt(process.env.PORT ?? "3000", 10);
  const host = process.env.HOST ?? "127.0.0.1";

  const config = isDemo ? null : loadConfig();
  const guidIssuer = isDemo
    ? new DemoGuidAuthority()
    : new DynamoGuidAuthority({
        region: config!.awsRegion,
        tableName: config!.dynamoCounterTable,
        counterKey: config!.dynamoCounterKey
      });
  const archive = isDemo
    ? new DemoS3Archive()
    : new S3ArchiveStore({
        region: config!.awsRegion,
        bucket: config!.s3ArchiveBucket,
        lockMode: config!.s3ObjectLockMode,
        lockDays: config!.s3ObjectLockDays
      });
  const index = isDemo
    ? new DemoIndexStore()
    : new SupabaseIndexStore({
        url: config!.supabaseUrl,
        anonKey: config!.supabaseAnonKey,
        serviceRoleKey: config!.supabaseServiceRoleKey
      });
  const validator = new RegistryValidator();
  const registry = new RegistryService(guidIssuer, archive, index, validator);

  async function authenticate(req: IncomingMessage): Promise<string> {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith("Bearer ")) {
      throw new RegistryError("Missing or invalid Authorization Bearer token", 401);
    }
    const token = auth.slice(7).trim();
    if (!isDemo && config!.authMode === "dev-token") {
      const mapped = config!.devTokenMap.get(token);
      if (!mapped) throw new RegistryError("Unauthorized token", 401);
      return mapped;
    }
    const owner = await index.resolveOwnerFromAuthToken(token);
    if (!owner) throw new RegistryError("Unauthorized token", 401);
    return owner;
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
      const method = req.method ?? "GET";

      if (url.pathname === "/health" && method === "GET") {
        await archive.healthCheck();
        const hwm = await guidIssuer.getHighWaterMark();
        sendJson(res, 200, { status: "ok", demo_mode: isDemo, guid_high_water_mark: hwm });
        return;
      }

      if (url.pathname === "/api/demo-info" && method === "GET") {
        if (!isDemo) {
          sendJson(res, 404, { error: "Not found" });
          return;
        }
        sendJson(res, 200, { demo: true, token: "demo-token-1" });
        return;
      }

      if (url.pathname === "/mcp" && method === "POST") {
        const ownerGuid = await authenticate(req);
        const body = await readJsonBody(req);
        const mcpServer = createRegistryMcpServer(registry, ownerGuid);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, body);
        return;
      }

      if (url.pathname.startsWith("/api/")) {
        const ownerGuid = await authenticate(req);

        if (url.pathname === "/api/bootstrap" && method === "POST") {
          const result = await registry.bootstrap(ownerGuid);
          sendJson(res, 200, result);
          return;
        }
        if (url.pathname === "/api/templates" && method === "GET") {
          const search = url.searchParams.get("search") ?? undefined;
          const rows = await registry.listTemplates(ownerGuid, search);
          sendJson(res, 200, { items: rows });
          return;
        }
        if (url.pathname === "/api/templates" && method === "POST") {
          const body = await readJsonBody(req);
          const result = await registry.registerTemplate(ownerGuid, body as never);
          sendJson(res, 201, result);
          return;
        }
        if (url.pathname.startsWith("/api/templates/") && method === "GET") {
          const guid = url.pathname.slice("/api/templates/".length);
          const row = await registry.getTemplate(ownerGuid, guid);
          sendJson(res, 200, row);
          return;
        }
        if (url.pathname === "/api/instances" && method === "GET") {
          const templateGuid = url.searchParams.get("template_guid") ?? undefined;
          const search = url.searchParams.get("search") ?? undefined;
          const rows = await registry.listInstances(ownerGuid, templateGuid, search);
          sendJson(res, 200, { items: rows });
          return;
        }
        if (url.pathname === "/api/instances" && method === "POST") {
          const body = await readJsonBody(req);
          const result = await registry.registerInstance(ownerGuid, body as never);
          sendJson(res, 201, result);
          return;
        }
        if (url.pathname.startsWith("/api/instances/") && method === "GET") {
          const guid = url.pathname.slice("/api/instances/".length);
          const row = await registry.getInstance(ownerGuid, guid);
          sendJson(res, 200, row);
          return;
        }
        if (url.pathname.startsWith("/api/history/") && method === "GET") {
          const targetGuid = url.pathname.slice("/api/history/".length);
          const rows = await registry.getHistory(ownerGuid, targetGuid);
          sendJson(res, 200, { items: rows });
          return;
        }
        if (url.pathname === "/api/audit" && method === "POST") {
          const report = await registry.audit();
          sendJson(res, 200, report);
          return;
        }
        if (url.pathname === "/api/rebuild" && method === "POST") {
          const report = await registry.rebuild();
          sendJson(res, 200, report);
          return;
        }
        sendJson(res, 404, { error: "API route not found" });
        return;
      }

      // Static UI serving from dist/ui
      const uiRoot = resolve(process.cwd(), "dist/ui");
      const reqPath = url.pathname === "/" ? "/index.html" : url.pathname;
      const filePath = resolve(uiRoot, `.${reqPath}`);
      if (filePath.startsWith(uiRoot) && existsSync(filePath)) {
        const content = readFileSync(filePath);
        const mime = MIME_TYPES[extname(filePath)] ?? "application/octet-stream";
        res.writeHead(200, { "Content-Type": mime });
        res.end(content);
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof RegistryError) {
        sendJson(res, err.statusCode, { error: err.message });
        return;
      }
      sendJson(res, 500, { error: (err as Error).message });
    }
  });

  const listenPort = config?.port ?? port;
  const listenHost = config?.host ?? host;
  server.listen(listenPort, listenHost, () => {
    console.log(`SAFI Registry listening on http://${listenHost}:${listenPort}${isDemo ? " [DEMO MODE]" : ""}`);
  });
  return registry;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("server.js")) {
  startServer();
}
