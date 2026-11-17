import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const cliRoot = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(scriptDir, "../../..");
const webDist = path.resolve(scriptDir, "../../web/dist");
const targetPublic = path.resolve(cliRoot, "dist/public");
const binPath = path.resolve(cliRoot, "dist/bin.js");

if (fs.existsSync(webDist)) {
  fs.rmSync(targetPublic, { recursive: true, force: true });
  fs.cpSync(webDist, targetPublic, { recursive: true });
  console.log(`Copied @roxy/web build into ${targetPublic}`);
} else {
  console.warn(`Warning: ${webDist} not found; skipping web asset bundle.`);
}

// Copy README.md and LICENSE into packages/cli for npm packaging
for (const docFile of ["README.md", "LICENSE"]) {
  const src = path.join(repoRoot, docFile);
  const dest = path.join(cliRoot, docFile);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
  }
}

// Ensure CLI entrypoint has executable permissions
if (fs.existsSync(binPath)) {
  fs.chmodSync(binPath, 0o755);
}
