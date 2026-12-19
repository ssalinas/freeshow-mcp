import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { FreeShowClient } from "./client.js"
import type { Config } from "./config.js"
import { registerAdvancedTools } from "./tools/advanced.js"
import { registerAuthoringTools, SHOW_TEXT_FORMAT } from "./tools/authoring.js"
import { registerControlTools } from "./tools/control.js"
import { registerSharedTools } from "./tools/shared.js"
import type { ToolContext } from "./tools/util.js"

export const VERSION = "0.1.0"

const INSTRUCTIONS = `This server talks to FreeShow, free presentation software used mostly by churches, running on the user's computer.
Vocabulary: a "show" is one presentation (song, sermon, scripture...). It has slides grouped into groups (Verse 1, Chorus...) and one or more layouts (orders of those groups).
A "project" is a service plan: an ordered list of shows, media files and sections.
Slide numbers and positions are 1-based everywhere. Find ids with list_shows / list_projects before acting on them.
Tools that change the live output affect what an audience sees right now: when the user has not clearly asked for an on-screen change, confirm first, and check get_live_status after.`

export function createServer(config: Config, client = new FreeShowClient(config)) {
    const server = new McpServer({ name: "freeshow", title: "FreeShow", version: VERSION }, { instructions: INSTRUCTIONS })
    const ctx: ToolContext = { server, client }

    registerSharedTools(ctx)
    if (config.toolsets.includes("authoring")) registerAuthoringTools(ctx)
    if (config.toolsets.includes("control")) registerControlTools(ctx)
    if (config.toolsets.includes("advanced")) registerAdvancedTools(ctx)

    server.registerResource(
        "show-text-format",
        "freeshow://docs/show-text-format",
        { title: "FreeShow plain-text show format", description: "How to write text for create_show and update_show_text.", mimeType: "text/markdown" },
        async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: SHOW_TEXT_FORMAT }] })
    )

    return server
}
