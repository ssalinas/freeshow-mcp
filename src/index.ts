#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { FreeShowClient, FreeShowError } from "./client.js"
import { type Config, loadConfig, TOOLSETS } from "./config.js"
import { createServer, VERSION } from "./server.js"
import { runSetup } from "./setup.js"

const HELP = `freeshow-mcp ${VERSION} - MCP server for FreeShow

Usage:
  freeshow-mcp                 Start the MCP server on stdio (what MCP clients run)
  freeshow-mcp check           Test the connection to FreeShow
  freeshow-mcp setup [--client claude-desktop|claude-code|cursor|vscode|windsurf] [--write] [--name freeshow]
                               Print (or with --write, install) the config for an MCP client

Options (or environment variables):
  --host <host>          FREESHOW_HOST        Computer running FreeShow (default 127.0.0.1)
  --port <port>          FREESHOW_PORT        API port shown in FreeShow (default 5505; REST uses port + 1)
  --rest-port <port>     FREESHOW_REST_PORT   Use this REST port instead of port + 1
  --password <password>  FREESHOW_PASSWORD    API password, if one is set in FreeShow
  --toolsets <list>      FREESHOW_TOOLSETS    Comma-separated: ${TOOLSETS.join(", ")}, all (default authoring,control)
  --timeout <ms>         FREESHOW_TIMEOUT_MS  Request timeout (default 15000)

Turn on FreeShow's API in FreeShow: Settings > Connection > API.`

async function check(config: Config): Promise<number> {
    const client = new FreeShowClient(config)
    console.log(`Connecting to FreeShow at ${client.url} ...`)
    try {
        const shows = (await client.get<Record<string, unknown>>("get_shows")) || {}
        const projects = (await client.get<Record<string, unknown>>("get_projects")) || {}
        console.log(`OK: FreeShow answered. ${Object.keys(shows).length} shows, ${Object.keys(projects).length} projects.`)
        console.log(`Toolsets enabled: ${config.toolsets.join(", ")}`)
        return 0
    } catch (err) {
        console.error(err instanceof FreeShowError ? err.message : `Error: ${(err as Error).message}`)
        return 1
    }
}

async function main() {
    const argv = process.argv.slice(2)
    const command = argv[0] && !argv[0].startsWith("--") ? argv[0] : "serve"
    const rest = command === "serve" ? argv : argv.slice(1)

    if (command === "help" || argv.includes("--help") || argv.includes("-h")) {
        console.log(HELP)
        return
    }
    if (command === "version" || argv.includes("--version")) {
        console.log(VERSION)
        return
    }

    let config: Config
    try {
        config = loadConfig(rest)
    } catch (err) {
        console.error((err as Error).message)
        process.exit(1)
    }

    if (command === "check") process.exit(await check(config))
    if (command === "setup") process.exit(runSetup(rest, config))
    if (command !== "serve") {
        console.error(`Unknown command "${command}".\n\n${HELP}`)
        process.exit(1)
    }

    const server = createServer(config)
    await server.connect(new StdioServerTransport())
    // stdout carries the protocol; log to stderr only.
    console.error(`freeshow-mcp ${VERSION} ready (FreeShow at ${new FreeShowClient(config).url}, toolsets: ${config.toolsets.join(", ")})`)
}

main().catch((err) => {
    console.error(err)
    process.exit(1)
})
