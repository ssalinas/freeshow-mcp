import { z } from "zod"
import { summarizeShow } from "../format.js"
import { loadShow } from "./shared.js"
import { fail, json, sleep, tool, type ToolContext } from "./util.js"

export function registerAdvancedTools(ctx: ToolContext) {
    const { client } = ctx

    tool(
        ctx,
        "run_freeshow_action",
        {
            title: "Run any FreeShow API action",
            kind: "destructive",
            description:
                "Send any action from FreeShow's API (https://freeshow.app/api) with its parameters, for things the other tools do not cover " +
                "(OBS, Spotify, streaming, recording, MIDI/REST emitters, stage layouts, cameras, NDI...). " +
                "Actions starting with get_ return data; others return nothing. Any `index` parameter is 1-based. " +
                "Prefer the dedicated tools when one fits.",
            input: {
                action: z.string().regex(/^[a-z0-9_]+$/, "Action ids are lower_snake_case, e.g. next_slide").describe('Action id, e.g. "start_camera".'),
                params: z.record(z.string(), z.unknown()).default({}).describe("Parameters for the action.")
            }
        },
        async ({ action, params }) => {
            const res = await client.request(action, params)
            return json(res === undefined ? { sent: action, response: null } : { sent: action, response: res })
        }
    )

    tool(
        ctx,
        "replace_show_data",
        {
            title: "Replace show data",
            kind: "destructive",
            description:
                "Overwrite a show with a complete FreeShow show object (as returned by get_show with raw=true). " +
                "Use for styling or structure changes the text tools cannot make. Always start from the current raw show and change only what you need.",
            input: {
                showId: z.string(),
                show: z.record(z.string(), z.unknown()).describe("Full FreeShow show object: name, category, settings, timestamps, meta, slides, layouts, media.")
            }
        },
        async ({ showId, show }) => {
            const current = await loadShow(ctx, showId)
            if (!current) return fail(`No show with id "${showId}".`)
            for (const key of ["slides", "layouts", "settings"]) {
                if (!show[key] || typeof show[key] !== "object") return fail(`show.${key} is missing. Start from get_show with raw=true.`)
            }
            await client.run("set_show", { id: showId, value: JSON.stringify(show) })
            await sleep(300)
            return json({ replaced: true, ...summarizeShow(showId, await client.get("get_show", { id: showId })) })
        }
    )
}
