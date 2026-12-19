import { z } from "zod"
import { summarizeProject, summarizeProjectList, summarizeShow, summarizeShowList } from "../format.js"
import { fail, json, position, tool, type ToolContext } from "./util.js"

/* eslint-disable @typescript-eslint/no-explicit-any */

export async function getShowsIndex(ctx: ToolContext): Promise<Record<string, any>> {
    return (await ctx.client.get<Record<string, any>>("get_shows")) || {}
}

export async function getProjectsIndex(ctx: ToolContext): Promise<Record<string, any>> {
    return (await ctx.client.get<Record<string, any>>("get_projects")) || {}
}

/** Loads a show by id after checking it exists. FreeShow takes ~10 s to answer get_show for an unknown id, so check first. */
export async function loadShow(ctx: ToolContext, showId: string): Promise<any | undefined> {
    const shows = await getShowsIndex(ctx)
    if (!shows[showId]) return undefined
    return ctx.client.get("get_show", { id: showId })
}

export function registerSharedTools(ctx: ToolContext) {
    tool(
        ctx,
        "list_shows",
        {
            title: "List shows",
            kind: "read",
            description:
                "List shows (songs, sermons, announcements, scripture...) in the FreeShow library. Returns id, name and category. " +
                "Use `query` to search by name; results are capped by `limit`.",
            input: {
                query: z.string().optional().describe("Case-insensitive text to look for in the show name."),
                category: z.string().optional().describe("Only shows in this category id (see list_categories)."),
                limit: z.number().int().min(1).max(500).default(50).describe("Maximum number of shows to return.")
            }
        },
        async ({ query, category, limit }) => json(summarizeShowList(await getShowsIndex(ctx), { query, category, limit }))
    )

    tool(
        ctx,
        "get_show",
        {
            title: "Get show",
            kind: "read",
            description:
                "Get one show: its layouts, groups (Verse, Chorus...) and every slide of a layout in presentation order with its text. " +
                "Each slide has a 1-based `number`, which is what go_to_slide and set_slide_disabled take. " +
                "Set `raw` to get FreeShow's full internal JSON instead (large).",
            input: {
                showId: z.string().describe("Show id (from list_shows)."),
                layoutId: z.string().optional().describe("Layout to list slides for. Defaults to the show's active layout."),
                raw: z.boolean().default(false).describe("Return the complete FreeShow show object.")
            }
        },
        async ({ showId, layoutId, raw }) => {
            const show = await loadShow(ctx, showId)
            if (!show) return fail(`No show with id "${showId}". Use list_shows to find the id.`)
            return json(raw ? show : summarizeShow(showId, show, layoutId))
        }
    )

    tool(
        ctx,
        "list_projects",
        {
            title: "List projects",
            kind: "read",
            description: "List projects (service plans / run sheets), most recently changed first. A project is an ordered list of shows, media and sections.",
            input: {
                query: z.string().optional().describe("Case-insensitive text to look for in the project name."),
                includeArchived: z.boolean().default(false),
                limit: z.number().int().min(1).max(500).default(50)
            }
        },
        async ({ query, includeArchived, limit }) => json(summarizeProjectList(await getProjectsIndex(ctx), { query, includeArchived, limit }))
    )

    tool(
        ctx,
        "get_project",
        {
            title: "Get project",
            kind: "read",
            description: "Get a project and its items in order. Each item has a 1-based `position`, its id (show id or media file path), type and name.",
            input: { projectId: z.string().describe("Project id (from list_projects).") }
        },
        async ({ projectId }) => {
            const projects = await getProjectsIndex(ctx)
            const project = projects[projectId]
            if (!project) return fail(`No project with id "${projectId}". Use list_projects to find the id.`)
            const shows = await getShowsIndex(ctx)
            return json(summarizeProject(projectId, project, shows))
        }
    )

    tool(
        ctx,
        "get_slide_image",
        {
            title: "Get slide image",
            kind: "read",
            description:
                "Render a slide as an image, using the first active output's style and resolution (half size). " +
                "With no arguments it renders the slide that is live now. Needs an active output in FreeShow.",
            input: {
                showId: z.string().optional().describe("Show to render. Defaults to the live show."),
                layoutId: z.string().optional().describe("Layout of the show. Defaults to the live or active layout."),
                slideNumber: position("slide in the layout").optional().describe("1-based slide number. Defaults to the live slide.")
            }
        },
        async ({ showId, layoutId, slideNumber }) => {
            const params: Record<string, unknown> = {}
            if (showId) params.showId = showId
            if (layoutId) params.layoutId = layoutId
            if (slideNumber !== undefined) params.index = slideNumber
            const image = await ctx.client.get<string>("get_slide_thumbnail", params)
            if (!image) return fail("FreeShow returned no image. Make sure an output is active and a slide is live, or pass showId and slideNumber.")

            const match = /^data:([^;]+);base64,(.*)$/s.exec(image)
            return {
                content: [{ type: "image", data: match ? match[2] : image, mimeType: match ? match[1] : "image/png" }]
            }
        }
    )
}
