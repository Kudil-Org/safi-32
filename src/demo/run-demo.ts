import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { startServer } from "../server.js";

process.env.DEMO_MODE = "true";
process.env.PORT = process.env.PORT ?? "3000";
process.env.HOST = process.env.HOST ?? "127.0.0.1";

async function main() {
  const registry = startServer();
  const demoOwner = "00000000-0000-8000-8000-000000000001";

  const root = await registry.bootstrap(demoOwner);
  const sampleTmpl = JSON.parse(readFileSync(resolve(process.cwd(), "examples/sample-template.json"), "utf8"));
  const tmpl = await registry.registerTemplate(demoOwner, {
    parent_template_guid: root.guid,
    ...sampleTmpl
  });

  const sampleInst = JSON.parse(readFileSync(resolve(process.cwd(), "examples/sample-instance.json"), "utf8"));
  await registry.registerInstance(demoOwner, {
    template_guid: tmpl.guid,
    ...sampleInst
  });

  console.log("[DEMO MODE] Seeded Root Template, sample Template, and sample Instance.");
  console.log("[DEMO MODE] Open http://127.0.0.1:3000 in your browser to explore the UI.");
}

main().catch((err) => {
  console.error("Failed to start demo server:", err);
  process.exit(1);
});
