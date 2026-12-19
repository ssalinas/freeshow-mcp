export const TOOLSETS = ["authoring", "control", "advanced"] as const
export type Toolset = (typeof TOOLSETS)[number]

export const DEFAULT_TOOLSETS: Toolset[] = ["authoring", "control"]

export interface Config {
    /** Host running FreeShow. */
    host: string
    /** The API port shown in FreeShow (Settings > Connection > API). The REST endpoint listens on this port + 1. */
    port: number
    /** Explicit REST port; overrides port + 1. */
    restPort?: number
    /** Optional API password set in FreeShow. */
    password?: string
    /** Which groups of tools to expose. */
    toolsets: Toolset[]
    /** How long to wait for FreeShow to answer a request. */
    timeoutMs: number
}

export function parseToolsets(value: string | undefined): Toolset[] {
    if (!value || !value.trim()) return [...DEFAULT_TOOLSETS]

    const requested = value
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)

    if (requested.includes("all")) return [...TOOLSETS]

    const unknown = requested.filter((s) => !(TOOLSETS as readonly string[]).includes(s))
    if (unknown.length) {
        throw new Error(`Unknown toolset(s): ${unknown.join(", ")}. Valid values: ${TOOLSETS.join(", ")}, all`)
    }

    return [...new Set(requested)] as Toolset[]
}

function parsePort(value: string | undefined, name: string): number | undefined {
    if (value === undefined || value === "") return undefined
    const port = Number(value)
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${name} must be a port number between 1 and 65535, got "${value}"`)
    return port
}

/** Reads `--flag value` and `--flag=value` style arguments. */
export function parseFlags(argv: string[]): Record<string, string> {
    const flags: Record<string, string> = {}
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]
        if (!arg.startsWith("--")) continue

        const eq = arg.indexOf("=")
        if (eq !== -1) {
            flags[arg.slice(2, eq)] = arg.slice(eq + 1)
            continue
        }

        const next = argv[i + 1]
        if (next !== undefined && !next.startsWith("--")) {
            flags[arg.slice(2)] = next
            i++
        } else {
            flags[arg.slice(2)] = "true"
        }
    }
    return flags
}

/** Drops empty values and unfilled `${user_config.x}` placeholders that an extension host may pass through. */
function cleanEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const out: NodeJS.ProcessEnv = {}
    for (const [k, v] of Object.entries(env)) {
        if (v === undefined || v.trim() === "" || /^\$\{[^}]+\}$/.test(v.trim())) continue
        out[k] = v.trim()
    }
    return out
}

export function loadConfig(argv: string[] = [], rawEnv: NodeJS.ProcessEnv = process.env): Config {
    const flags = parseFlags(argv)
    const env = cleanEnv(rawEnv)

    const timeout = Number(flags["timeout"] ?? env.FREESHOW_TIMEOUT_MS ?? 15000)

    return {
        host: flags["host"] || env.FREESHOW_HOST || "127.0.0.1",
        port: parsePort(flags["port"] ?? env.FREESHOW_PORT, "FREESHOW_PORT") ?? 5505,
        restPort: parsePort(flags["rest-port"] ?? env.FREESHOW_REST_PORT, "FREESHOW_REST_PORT"),
        password: flags["password"] || env.FREESHOW_PASSWORD || undefined,
        toolsets: parseToolsets(flags["toolsets"] ?? env.FREESHOW_TOOLSETS),
        timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 15000
    }
}

export function restUrl(config: Pick<Config, "host" | "port" | "restPort">): string {
    const port = config.restPort ?? config.port + 1
    const host = config.host.includes(":") && !config.host.startsWith("[") ? `[${config.host}]` : config.host
    return `http://${host}:${port}/`
}
