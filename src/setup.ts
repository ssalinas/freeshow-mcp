import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { type Config, DEFAULT_TOOLSETS, parseFlags } from "./config.js"

export const CLIENTS = ["claude-desktop", "claude-code", "cursor", "vscode", "windsurf"] as const
type Client = (typeof CLIENTS)[number]

interface ServerEntry {
    command: string
    args: string[]
    env?: Record<string, string>
}

const PACKAGE = "freeshow-mcp"

function configPath(client: Client): string | undefined {
    const home = homedir()
    switch (client) {
        case "claude-desktop":
            if (process.platform === "darwin") return join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json")
            if (process.platform === "win32") return join(process.env.APPDATA || join(home, "AppData", "Roaming"), "Claude", "claude_desktop_config.json")
            return join(home, ".config", "Claude", "claude_desktop_config.json")
        case "cursor":
            return join(home, ".cursor", "mcp.json")
        case "windsurf":
            return join(home, ".codeium", "windsurf", "mcp_config.json")
        default:
            return undefined
    }
}

/** Builds the env block for the server, leaving out values that match the defaults. */
function envFor(config: Config): Record<string, string> {
    const env: Record<string, string> = {}
    if (config.host !== "127.0.0.1") env.FREESHOW_HOST = config.host
    if (config.port !== 5505) env.FREESHOW_PORT = String(config.port)
    if (config.restPort) env.FREESHOW_REST_PORT = String(config.restPort)
    if (config.password) env.FREESHOW_PASSWORD = config.password
    const toolsets = config.toolsets.join(",")
    if (toolsets !== DEFAULT_TOOLSETS.join(",")) env.FREESHOW_TOOLSETS = toolsets
    return env
}

function entryFor(config: Config): ServerEntry {
    // Windows needs cmd /c to run npx from a GUI app.
    const base = process.platform === "win32" ? { command: "cmd", args: ["/c", "npx", "-y", PACKAGE] } : { command: "npx", args: ["-y", PACKAGE] }
    const env = envFor(config)
    return Object.keys(env).length ? { ...base, env } : base
}

function shellQuote(s: string) {
    return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`
}

export function snippet(client: Client, config: Config, name: string): string {
    const entry = entryFor(config)
    switch (client) {
        case "claude-code": {
            const envArgs = Object.entries(entry.env || {}).map(([k, v]) => `-e ${k}=${shellQuote(v)}`)
            return ["claude mcp add", name, "--scope user", ...envArgs, "--", entry.command, ...entry.args].join(" ")
        }
        case "vscode":
            return JSON.stringify({ servers: { [name]: { type: "stdio", ...entry } } }, null, 2)
        default:
            return JSON.stringify({ mcpServers: { [name]: entry } }, null, 2)
    }
}

function writeConfig(client: Client, config: Config, name: string): string {
    const path = configPath(client)
    if (!path) throw new Error(`--write is not supported for ${client}. Run the printed command or paste the snippet instead.`)

    let current: Record<string, unknown> = {}
    if (existsSync(path)) {
        const raw = readFileSync(path, "utf8")
        if (raw.trim()) {
            try {
                current = JSON.parse(raw)
            } catch {
                throw new Error(`${path} is not valid JSON; fix or remove it first.`)
            }
        }
        copyFileSync(path, `${path}.bak`)
    } else {
        mkdirSync(dirname(path), { recursive: true })
    }

    const servers = (current.mcpServers as Record<string, unknown>) || {}
    servers[name] = entryFor(config)
    current.mcpServers = servers
    writeFileSync(path, JSON.stringify(current, null, 2) + "\n")
    return path
}

export function runSetup(argv: string[], config: Config): number {
    const flags = parseFlags(argv)
    const client = (flags["client"] || "claude-desktop") as Client
    if (!CLIENTS.includes(client)) {
        console.error(`Unknown client "${client}". Choose one of: ${CLIENTS.join(", ")}`)
        return 1
    }
    const name = flags["name"] || "freeshow"

    if (flags["write"] === "true") {
        try {
            const path = writeConfig(client, config, name)
            console.log(`Added the "${name}" server to ${path}`)
            console.log(`(A backup of the previous file, if any, is next to it as .bak.) Restart ${client} to load it.`)
            return 0
        } catch (err) {
            console.error((err as Error).message)
            return 1
        }
    }

    const path = configPath(client)
    if (client === "claude-code") console.log("Run this command:\n")
    else if (path) console.log(`Add this to ${path} (or run again with --write to do it for you):\n`)
    else console.log("Add this to .vscode/mcp.json in your workspace (or your user MCP settings):\n")
    console.log(snippet(client, config, name))
    return 0
}
