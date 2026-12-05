// Bundles scripts/demo-company.ts with esbuild and runs it. See docs/demo-company.md.
import { build } from "esbuild";
import { mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, ".test-out");
mkdirSync(out, { recursive: true });
await build({
  entryPoints: [path.join(root, "scripts/demo-company.ts")],
  outfile: path.join(out, "demo-company.mjs"), bundle: true, platform: "node", format: "esm", packages: "external",
  alias: { "@": root, "server-only": path.join(root, "scripts/server-only-stub.mjs") }, logLevel: "warning",
});
const r = spawnSync(process.execPath, [path.join(out, "demo-company.mjs"), ...process.argv.slice(2)], { stdio: "inherit", env: { ...process.env, TZ: "UTC" } });
process.exit(r.status ?? 1);
