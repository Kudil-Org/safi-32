import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { RegistryService } from "../registry/registry-service.js";

export function createRegistryMcpServer(registry: RegistryService, ownerGuid: string): McpServer {
  const server = new McpServer({
    name: "safi-registry-mcp",
    version: "1.0.0"
  });

  server.tool(
    "register_template",
    "Register an immutable Template release under an existing parent Template GUID.",
    {
      parent_template_guid: z.string(),
      name: z.string().min(1),
      schema: z.record(z.unknown()),
      template_json: z.record(z.unknown()),
      source_uri: z.string().url(),
      idempotency_key: z.string().min(1)
    },
    async (args) => {
      const result = await registry.registerTemplate(ownerGuid, args);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.tool(
    "register_instance",
    "Register an immutable Instance validated against an exact Template GUID.",
    {
      template_guid: z.string(),
      configuration: z.record(z.unknown()),
      projection: z.record(z.unknown()),
      location: z.string().min(1),
      idempotency_key: z.string().min(1)
    },
    async (args) => {
      const result = await registry.registerInstance(ownerGuid, args);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.tool(
    "get_template",
    "Get an authorized Template registration by GUID.",
    { guid: z.string() },
    async ({ guid }) => {
      const result = await registry.getTemplate(ownerGuid, guid);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.tool(
    "get_instance",
    "Get an authorized Instance registration by GUID.",
    { guid: z.string() },
    async ({ guid }) => {
      const result = await registry.getInstance(ownerGuid, guid);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.tool(
    "list_templates",
    "List authorized Templates with optional search filter.",
    {
      search: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional()
    },
    async ({ search, limit }) => {
      const result = await registry.listTemplates(ownerGuid, search, limit);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.tool(
    "list_instances",
    "List authorized Instances with optional template_guid or search filter.",
    {
      template_guid: z.string().optional(),
      search: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional()
    },
    async ({ template_guid, search, limit }) => {
      const result = await registry.listInstances(ownerGuid, template_guid, search, limit);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.tool(
    "get_history",
    "Get authorized History events for a target GUID.",
    { target_guid: z.string() },
    async ({ target_guid }) => {
      const result = await registry.getHistory(ownerGuid, target_guid);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }
  );

  return server;
}
