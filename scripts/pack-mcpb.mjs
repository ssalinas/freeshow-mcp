// Builds freeshow.mcpb, a one-click Claude Desktop extension.
// Usage: npm run pack:mcpb
import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const stage = join(root, ".mcpb-build")
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"))

if (manifest.version !== pkg.version) {
    console.error(`manifest.json version ${manifest.version} does not match package.json ${pkg.version}`)
    process.exit(1)
}

rmSync(stage, { recursive: true, force: true })
mkdirSync(stage)
cpSync(join(root, "dist"), join(stage, "dist"), { recursive: true })
cpSync(join(root, "manifest.json"), join(stage, "manifest.json"))
for (const f of ["README.md", "LICENSE"]) cpSync(join(root, f), join(stage, f))

// Production dependencies only; no build step inside the bundle.
const { scripts, devDependencies, ...rest } = pkg
writeFileSync(join(stage, "package.json"), JSON.stringify(rest, null, 2))
const npm = process.platform === "win32" ? "npm.cmd" : "npm"
execFileSync(npm, ["install", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: stage, stdio: "inherit", shell: process.platform === "win32" })

const out = join(root, `freeshow-mcp-${pkg.version}.mcpb`)
execFileSync(npm, ["exec", "--yes", "--", "@anthropic-ai/mcpb", "pack", stage, out], { cwd: root, stdio: "inherit", shell: process.platform === "win32" })
rmSync(stage, { recursive: true, force: true })
console.log(`\nBuilt ${out}`)
