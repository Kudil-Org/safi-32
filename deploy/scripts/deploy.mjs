import { execSync } from "node:child_process";

console.log("[SOW 032] Running build before deploy...");
execSync("npm run build", { stdio: "inherit" });
console.log("[SOW 032] Build complete. Configure target HTTPS runtime (AWS/Supabase) per README.md.");
