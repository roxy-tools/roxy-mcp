import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(scriptDir, "../../web/dist");
const targetPublic = path.resolve(scriptDir, "../dist/public");

if (fs.existsSync(webDist)) {
  fs.rmSync(targetPublic, { recursive: true, force: true });
  fs.cpSync(webDist, targetPublic, { recursive: true });
  console.log(`Copied @roxy/web build into ${targetPublic}`);
} else {
  console.warn(`Warning: ${webDist} not found; skipping web asset bundle.`);
}
