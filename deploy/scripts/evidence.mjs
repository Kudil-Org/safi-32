import { writeFileSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { resolve } from "node:path";

let sha = "uncommitted";
try {
  sha = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
} catch {
  // git not initialized yet
}

const pkg = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8"));
const evidence = {
  sow: "032",
  generated_at_utc: new Date().toISOString(),
  git_sha: sha,
  package_version: pkg.version,
  node_version: process.version
};

writeFileSync(resolve(process.cwd(), "acceptance/EVIDENCE_SUMMARY.json"), JSON.stringify(evidence, null, 2));
console.log("Wrote acceptance/EVIDENCE_SUMMARY.json");
