import { z } from "zod"
import { nameMap, summarizeProject, summarizeShow } from "../format.js"
import { getProjectsIndex, getShowsIndex, loadShow } from "./shared.js"
import { fail, json, newId, position, sleep, tool, waitFor, type ToolContext } from "./util.js"

/* eslint-disable @typescript-eslint/no-explicit-any */

export const SHOW_TEXT_FORMAT = `Plain-text show format (FreeShow's "quick lyrics" format):
- A blank line separates slides.
- A line on its own like [Verse 1], [Chorus], [Bridge], [Intro] starts a new group (section). Blocks after it with no header of their own become extra slides of the same group.
- A line "x2" (up to x9) at the end of a block repeats that slide.
- Optional metadata lines in the first block, one per line: "Title: ...", "Artist: ...", "Author: ...", "CCLI: ...", "Key: ...", "Copyright: ...", "Notes: ...". They are stored as show metadata, not slides.
- Without headers FreeShow guesses verse/chorus from repeated text.

Example:
Title: Example Song
Artist: Example Artist

[Verse 1]
First line
Second line

Third line
Fourth line

[Chorus]
Chorus line one
Chorus line two
x2`

const PROJECT_ITEM_TYPES = ["show", "image", "video", "audio", "pdf", "ppt", "player", "section", "overlay", "camera", "screen", "ndi"] as const

export function registerAuthoringTools(ctx: ToolContext) {
    const { client } = ctx

    // ---------- SHOWS ----------

    tool(
        ctx,
        "list_categories",
        { title: "List show categories", kind: "read", description: "List the show categories (e.g. Songs, Scripture, Presentations) with their ids." },
        async () => json(nameMap(await client.get<Record<string, any>>("get_categories")))
    )

    tool(
        ctx,
        "get_show_text",
        {
            title: "Get show text",
            kind: "read",
            description: "Get a show's slides as plain text in the same format create_show and update_show_text use, ready to edit and send back.",
            input: { showId: z.string() }
        },
        async ({ showId }) => {
            const shows = await getShowsIndex(ctx)
            if (!shows[showId]) return fail(`No show with id "${showId}".`)
            const res = await client.get<{ id: string; value: string }>("get_plain_text", { id: showId })
            return json({ id: showId, name: shows[showId].name, text: res?.value ?? "" })
        }
    )

    tool(
        ctx,
        "create_show",
        {
            title: "Create show",
            kind: "write",
            description:
                "Create a new show (song lyrics, sermon notes, announcements...) from plain text and return its id and slides. " +
                "The show gets FreeShow's default style; use apply_template to restyle it.\n\n" +
                SHOW_TEXT_FORMAT,
            input: {
                text: z.string().min(1).describe("Slide text in the plain-text show format."),
                name: z.string().optional().describe("Show name. Defaults to a Title: line or the first line of text."),
                category: z.string().optional().describe("Category id (see list_categories)."),
                overwrite: z.boolean().default(false).describe("Replace an existing show with exactly this name instead of creating a second one.")
            }
        },
        async ({ text, name, category, overwrite }) => {
            const before = await getShowsIndex(ctx)

            let id: string | undefined
            if (overwrite && name) id = Object.entries(before).find(([, s]) => s?.name === name)?.[0]
            if (!id) id = newId()

            const params: Record<string, unknown> = { text, id }
            if (name) params.name = name
            if (category) params.category = category
            await client.run("create_show", params)

            const createdId = id
            const replacing = Boolean(before[createdId])
            const found = replacing ? (await sleep(500), true) : await waitFor(async () => (await getShowsIndex(ctx))[createdId])
            if (!found) return fail("FreeShow accepted the request but the new show did not appear. Check FreeShow for a message.")

            const show = await client.get("get_show", { id: createdId })
            return json({ [replacing ? "replaced" : "created"]: true, ...summarizeShow(createdId, show) })
        }
    )

    tool(
        ctx,
        "update_show_text",
        {
            title: "Update show text",
            kind: "write",
            description:
                "Replace all slide text of an existing show with new plain text (same format as create_show). " +
                "Slide styling is kept where groups match. Read the current text with get_show_text first.",
            input: {
                showId: z.string(),
                text: z.string().min(1)
            }
        },
        async ({ showId, text }) => {
            const show = await loadShow(ctx, showId) // also loads it into FreeShow's cache, which set_plain_text needs
            if (!show) return fail(`No show with id "${showId}".`)
            if (show.locked) return fail(`Show "${show.name}" is locked in FreeShow. Unlock it first.`)

            await client.run("set_plain_text", { id: showId, value: text })
            await sleep(300)
            const updated = await client.get("get_show", { id: showId })
            return json({ updated: true, ...summarizeShow(showId, updated) })
        }
    )

    tool(
        ctx,
        "delete_show",
        {
            title: "Delete show",
            kind: "destructive",
            description: "Delete a show from the library. FreeShow keeps it in its trash/undo history, but treat this as permanent. Confirm with the user first.",
            input: { showId: z.string() }
        },
        async ({ showId }) => {
            const shows = await getShowsIndex(ctx)
            if (!shows[showId]) return fail(`No show with id "${showId}".`)
            await client.run("delete_show", { id: showId })
            return json({ deleted: true, id: showId, name: shows[showId].name })
        }
    )

    // ---------- LAYOUT / ARRANGEMENT ----------

    tool(
        ctx,
        "set_active_layout",
        {
            title: "Set active layout",
            kind: "write",
            description: "Choose which layout (arrangement) of a show is used when it is presented. get_show lists a show's layouts.",
            input: { showId: z.string(), layoutId: z.string() }
        },
        async ({ showId, layoutId }) => {
            const show = await loadShow(ctx, showId)
            if (!show) return fail(`No show with id "${showId}".`)
            if (!show.layouts?.[layoutId]) return fail(`Show "${show.name}" has no layout "${layoutId}". Layouts: ${Object.keys(show.layouts || {}).join(", ")}`)
            await client.run("change_layout", { showId, layoutId })
            return json({ showId, activeLayout: layoutId })
        }
    )

    tool(
        ctx,
        "add_group_to_layout",
        {
            title: "Add group to layout",
            kind: "write",
            description:
                "Append another occurrence of an existing group (e.g. repeat the Chorus at the end) to the show's active layout. " +
                "groupId is a slide id from get_show's `groups` list. The show is opened in FreeShow to do this.",
            input: { showId: z.string(), groupId: z.string() }
        },
        async ({ showId, groupId }) => {
            const show = await loadShow(ctx, showId)
            if (!show) return fail(`No show with id "${showId}".`)
            if (!show.slides?.[groupId]) return fail(`Show "${show.name}" has no group "${groupId}".`)
            await client.run("id_select_show", { id: showId })
            await sleep(200)
            await client.run("add_group", { showId, groupId })
            await sleep(300)
            return json(summarizeShow(showId, await client.get("get_show", { id: showId })))
        }
    )

    tool(
        ctx,
        "move_group",
        {
            title: "Move group in layout",
            kind: "write",
            description: "Move a group within the show's active layout. Positions count groups only (not sub-slides), starting at 1.",
            input: {
                showId: z.string(),
                from: position("group to move"),
                to: position("place to move it to")
            }
        },
        async ({ showId, from, to }) => {
            const show = await loadShow(ctx, showId)
            if (!show) return fail(`No show with id "${showId}".`)
            await client.run("rearrange_groups", { showId, from: from - 1, to: to - 1 })
            await sleep(300)
            return json(summarizeShow(showId, await client.get("get_show", { id: showId })))
        }
    )

    tool(
        ctx,
        "set_slide_disabled",
        {
            title: "Enable or disable slide",
            kind: "write",
            description: "Disable (skip) or re-enable a slide in a layout. Disabled slides are skipped when presenting.",
            input: {
                showId: z.string(),
                slideNumber: position("slide in the layout (from get_show)"),
                disabled: z.boolean().optional().describe("true to disable, false to enable. Omit to toggle."),
                layoutId: z.string().optional()
            }
        },
        async ({ showId, slideNumber, disabled, layoutId }) => {
            const show = await loadShow(ctx, showId)
            if (!show) return fail(`No show with id "${showId}".`)
            const params: Record<string, unknown> = { showId, index: slideNumber }
            if (layoutId) params.layoutId = layoutId
            if (disabled !== undefined) params.value = disabled
            await client.run("disable_slide", params)
            await sleep(200)
            return json(summarizeShow(showId, await client.get("get_show", { id: showId }), layoutId))
        }
    )

    tool(
        ctx,
        "transpose_show",
        {
            title: "Transpose chords",
            kind: "write",
            description: "Transpose all chords in a show up or down by semitones.",
            input: {
                showId: z.string(),
                semitones: z.number().int().min(-11).max(11).refine((n) => n !== 0, "Must not be 0").describe("Positive to go up, negative to go down.")
            }
        },
        async ({ showId, semitones }) => {
            const show = await loadShow(ctx, showId)
            if (!show) return fail(`No show with id "${showId}".`)
            const action = semitones > 0 ? "transpose_show_up" : "transpose_show_down"
            for (let i = 0; i < Math.abs(semitones); i++) {
                await client.run(action, { id: showId })
                await sleep(150)
            }
            return json({ showId, transposed: semitones })
        }
    )

    tool(
        ctx,
        "apply_template",
        {
            title: "Apply template",
            kind: "write",
            description:
                "Apply a FreeShow template (text style/layout) to a show. The show is opened in FreeShow to do this. " +
                "FreeShow's API cannot list templates: use a template id the user gives you, or the `template` field of another show from get_show.",
            input: { showId: z.string(), templateId: z.string() }
        },
        async ({ showId, templateId }) => {
            const show = await loadShow(ctx, showId)
            if (!show) return fail(`No show with id "${showId}".`)
            if (show.locked) return fail(`Show "${show.name}" is locked in FreeShow.`)
            await client.run("id_select_show", { id: showId })
            await sleep(200)
            await client.run("set_template", { id: templateId })
            await sleep(300)
            const updated = await client.get<any>("get_show", { id: showId })
            return json({ showId, template: updated?.settings?.template ?? null, applied: updated?.settings?.template === templateId })
        }
    )

    // ---------- PROJECTS ----------

    tool(
        ctx,
        "create_project",
        {
            title: "Create project",
            kind: "write",
            description: "Create an empty project (service plan / run sheet) and return its id. Add items with add_to_project.",
            input: { name: z.string().min(1) }
        },
        async ({ name }) => {
            const id = newId()
            await client.run("create_project", { name, id })
            const project = await waitFor(async () => (await getProjectsIndex(ctx))[id])
            if (!project) return fail("FreeShow accepted the request but the project did not appear.")
            return json({ created: true, project: summarizeProject(id, project) })
        }
    )

    tool(
        ctx,
        "rename_project",
        {
            title: "Rename project",
            kind: "write",
            description: "Rename a project.",
            input: { projectId: z.string(), name: z.string().min(1) }
        },
        async ({ projectId, name }) => {
            const projects = await getProjectsIndex(ctx)
            if (!projects[projectId]) return fail(`No project with id "${projectId}".`)
            await client.run("rename_project", { id: projectId, name })
            return json({ projectId, name })
        }
    )

    tool(
        ctx,
        "delete_project",
        {
            title: "Delete project",
            kind: "destructive",
            description: "Delete a project. The shows in it are not deleted. Confirm with the user first.",
            input: { projectId: z.string() }
        },
        async ({ projectId }) => {
            const projects = await getProjectsIndex(ctx)
            if (!projects[projectId]) return fail(`No project with id "${projectId}".`)
            await client.run("delete_project", { id: projectId })
            return json({ deleted: true, id: projectId, name: projects[projectId].name })
        }
    )

    tool(
        ctx,
        "add_to_project",
        {
            title: "Add item to project",
            kind: "write",
            description:
                "Append an item to the end of a project: a show (itemId = show id), a media file (itemId = absolute file path on the FreeShow computer, " +
                "type image/video/audio/pdf/ppt), an online video (type player), or a section header (type section, give a name; itemId is optional). " +
                "The project is opened in FreeShow.",
            input: {
                projectId: z.string(),
                itemId: z.string().optional().describe("Show id, or file path for media. Optional for sections."),
                type: z.enum(PROJECT_ITEM_TYPES).default("show"),
                name: z.string().optional().describe("Display name; used for sections and media."),
                notes: z.string().optional().describe("Notes shown with the item."),
                layoutId: z.string().optional().describe("For shows: which layout to use in this project.")
            }
        },
        async ({ projectId, itemId, type, name, notes, layoutId }) => {
            const projects = await getProjectsIndex(ctx)
            if (!projects[projectId]) return fail(`No project with id "${projectId}".`)

            if (type === "show") {
                if (!itemId) return fail("itemId (the show id) is required for type show.")
                const shows = await getShowsIndex(ctx)
                if (!shows[itemId]) return fail(`No show with id "${itemId}".`)
            } else if (type !== "section" && !itemId) {
                return fail(`itemId is required for type ${type}.`)
            }

            const data: Record<string, unknown> = {}
            if (type !== "show") data.type = type
            if (name) data.name = name
            if (notes) data.notes = notes
            if (layoutId) data.layout = layoutId

            await client.run("add_to_project", { projectId, id: itemId || newId(), data })
            await sleep(200)
            const after = await getProjectsIndex(ctx)
            return json(summarizeProject(projectId, after[projectId], await getShowsIndex(ctx)))
        }
    )

    tool(
        ctx,
        "remove_project_item",
        {
            title: "Remove project item",
            kind: "write",
            description: "Remove the item at a position from a project (get_project lists positions). The show or file itself is not deleted.",
            input: { projectId: z.string(), position: position("item in the project") }
        },
        async ({ projectId, position: pos }) => {
            const projects = await getProjectsIndex(ctx)
            const project = projects[projectId]
            if (!project) return fail(`No project with id "${projectId}".`)
            const count = project.shows?.length ?? 0
            if (pos > count) return fail(`Project "${project.name}" has ${count} item(s); there is no position ${pos}.`)
            await client.run("remove_project_item", { id: projectId, index: pos })
            await sleep(200)
            const after = await getProjectsIndex(ctx)
            return json(summarizeProject(projectId, after[projectId], await getShowsIndex(ctx)))
        }
    )
}
