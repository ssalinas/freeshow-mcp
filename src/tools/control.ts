import { z } from "zod"
import { getShowsIndex } from "./shared.js"
import { fail, json, pickOne, position, sleep, tool, type ToolContext } from "./util.js"

/* eslint-disable @typescript-eslint/no-explicit-any */

const LOCK_NOTE = " Does nothing while the output is locked in FreeShow."

export function registerControlTools(ctx: ToolContext) {
    const { client } = ctx

    /** Runs an action, then reports what is live so the model can confirm the effect. */
    async function runAndReport(action: string, params: Record<string, unknown> = {}) {
        await client.run(action, params)
        await sleep(250)
        return json(await liveStatus())
    }

    async function liveStatus() {
        const [out, text, group, cleared] = await Promise.all([
            client.get<any>("get_output"),
            client.get<string>("get_output_slide_text"),
            client.get<string>("get_output_group_name"),
            client.get<any>("get_cleared")
        ])

        const status: Record<string, unknown> = { cleared: cleared ?? null }

        const slide = out?.slide
        if (slide?.id) {
            const shows = await getShowsIndex(ctx)
            status.slide = {
                showId: slide.id,
                showName: shows[slide.id]?.name ?? slide.name ?? null,
                layoutId: slide.layout ?? null,
                slideNumber: typeof slide.index === "number" ? slide.index + 1 : null,
                group: group || null,
                text: text ?? "",
                ...(slide.type && slide.type !== "show" ? { type: slide.type } : {}),
                ...(slide.page !== undefined ? { page: slide.page + 1, pages: slide.pages } : {})
            }
        } else {
            status.slide = null
        }

        const bg = out?.background
        if (bg && (bg.path || bg.id)) {
            status.background = { type: bg.type ?? null, path: bg.path ?? bg.id, loop: bg.loop, muted: bg.muted }
            if (bg.type === "video" || bg.type === "player" || !bg.type) {
                status.video = (await client.get("get_playing_video_state")) ?? null
            }
        } else {
            status.background = null
        }

        status.overlays = Array.isArray(out?.overlays) ? out.overlays : []
        status.audio = (await client.get("get_playing_audio_data")) ?? null
        return status
    }

    // ---------- STATUS ----------

    tool(
        ctx,
        "get_live_status",
        {
            title: "Get live status",
            kind: "read",
            description:
                "What is on the main output right now: the live show, slide number, group and text; the background media and video position; " +
                "active overlays; playing audio; and which layers are cleared. Call this before and after controlling the show."
        },
        async () => json(await liveStatus())
    )

    // ---------- SLIDES ----------

    tool(
        ctx,
        "next_slide",
        { title: "Next slide", kind: "live", description: "Go to the next slide on the outputs (like pressing the right arrow in FreeShow)." + LOCK_NOTE },
        async () => runAndReport("next_slide")
    )

    tool(
        ctx,
        "previous_slide",
        { title: "Previous slide", kind: "live", description: "Go to the previous slide on the outputs." + LOCK_NOTE },
        async () => runAndReport("previous_slide")
    )

    tool(
        ctx,
        "go_to_slide",
        {
            title: "Go to slide",
            kind: "live",
            description:
                "Present a specific slide by its number (from get_show). With a showId this puts that show live; without one it uses the show open in FreeShow." +
                LOCK_NOTE,
            input: {
                slideNumber: position("slide in the layout"),
                showId: z.string().optional(),
                layoutId: z.string().optional()
            }
        },
        async ({ slideNumber, showId, layoutId }) => {
            const params: Record<string, unknown> = { index: slideNumber }
            if (showId) params.showId = showId
            if (layoutId) params.layoutId = layoutId
            return runAndReport("index_select_slide", params)
        }
    )

    tool(
        ctx,
        "go_to_group",
        {
            title: "Go to group",
            kind: "live",
            description:
                "Jump to a group (section) of the live or open show. Give `name` to match a group label in the open show " +
                '(closest match, e.g. "Chorus", "Verse 2"), or `globalGroup` to jump to the next slide with that global group id ' +
                '(e.g. "chorus", "verse", "bridge"; see get_show groups).' +
                LOCK_NOTE,
            input: {
                name: z.string().optional(),
                globalGroup: z.string().optional()
            }
        },
        async (args) => {
            const key = pickOne(args, ["name", "globalGroup"], "group")
            return key === "name" ? runAndReport("name_select_slide", { value: args.name }) : runAndReport("id_select_group", { id: args.globalGroup })
        }
    )

    tool(
        ctx,
        "start_show",
        {
            title: "Start show",
            kind: "live",
            description: "Put a show live from its first slide." + LOCK_NOTE,
            input: { showId: z.string() }
        },
        async ({ showId }) => {
            const shows = await getShowsIndex(ctx)
            if (!shows[showId]) return fail(`No show with id "${showId}".`)
            return runAndReport("start_show", { id: showId })
        }
    )

    tool(
        ctx,
        "open_show",
        {
            title: "Open show",
            kind: "live",
            description: "Open a show in FreeShow's main view without putting it live (the operator sees it; the audience does not).",
            input: { showId: z.string().optional(), name: z.string().optional().describe("Closest-match show name.") }
        },
        async (args) => {
            const key = pickOne(args, ["showId", "name"], "show")
            if (key === "showId") await client.run("id_select_show", { id: args.showId })
            else await client.run("name_select_show", { value: args.name })
            return json({ opened: true })
        }
    )

    // ---------- PROJECT NAVIGATION ----------

    tool(
        ctx,
        "open_project",
        {
            title: "Open project",
            kind: "live",
            description: "Make a project the active one in FreeShow. Choose it by id, by closest-match name, or by 1-based position in the name-sorted project list.",
            input: {
                projectId: z.string().optional(),
                name: z.string().optional(),
                position: position("project in the alphabetical project list").optional()
            }
        },
        async (args) => {
            const key = pickOne(args, ["projectId", "name", "position"], "project")
            if (key === "projectId") await client.run("id_select_project", { id: args.projectId })
            else if (key === "name") await client.run("name_select_project", { value: args.name })
            else await client.run("index_select_project", { index: args.position })
            return json({ opened: true })
        }
    )

    tool(
        ctx,
        "select_project_item",
        {
            title: "Select project item",
            kind: "live",
            description:
                "In the active project, open the next or previous item, or the item at a position (from get_project). " +
                "This opens the item for the operator; use start_show / go_to_slide or the item's media to put it live.",
            input: {
                direction: z.enum(["next", "previous"]).optional(),
                position: position("item in the active project").optional()
            }
        },
        async (args) => {
            const key = pickOne(args, ["direction", "position"], "item")
            if (key === "direction") await client.run(args.direction === "next" ? "next_project_item" : "previous_project_item")
            else await client.run("index_select_project_item", { index: args.position })
            return json({ selected: true })
        }
    )

    tool(
        ctx,
        "start_project_item",
        {
            title: "Start project item by name",
            kind: "live",
            description: "In the active project, find the item whose name matches exactly (case-insensitive) and start it." + LOCK_NOTE,
            input: { name: z.string() }
        },
        async ({ name }) => runAndReport("name_start_project_item", { value: name })
    )

    // ---------- CLEAR ----------

    tool(
        ctx,
        "clear_output",
        {
            title: "Clear output",
            kind: "live",
            description:
                "Clear a layer of the output: all, slide (text), background (media), overlays, audio, next_timer (slide auto-advance), or drawing. " +
                "Give overlayId to remove just one overlay. restore_output brings back what was cleared.",
            input: {
                layer: z.enum(["all", "slide", "background", "overlays", "audio", "next_timer", "drawing"]).optional(),
                overlayId: z.string().optional()
            }
        },
        async (args) => {
            const key = pickOne(args, ["layer", "overlayId"], "thing to clear")
            if (key === "overlayId") return runAndReport("clear_overlay", { id: args.overlayId })
            const actions: Record<string, string> = {
                all: "clear_all",
                slide: "clear_slide",
                background: "clear_background",
                overlays: "clear_overlays",
                audio: "clear_audio",
                next_timer: "clear_next_timer",
                drawing: "clear_drawing"
            }
            return runAndReport(actions[args.layer!])
        }
    )

    tool(
        ctx,
        "restore_output",
        { title: "Restore output", kind: "live", description: "Restore the layers that were last cleared." },
        async () => runAndReport("restore_output")
    )

    // ---------- OVERLAYS ----------

    tool(
        ctx,
        "show_overlay",
        {
            title: "Show overlay",
            kind: "live",
            description:
                "Show (or toggle off, if it is already showing) an overlay such as a lower third or logo. Choose by id, closest-match name, or 1-based position " +
                "in FreeShow's overlay list. FreeShow's API cannot list overlays, so ask the user for names." +
                LOCK_NOTE,
            input: {
                overlayId: z.string().optional(),
                name: z.string().optional(),
                position: position("overlay").optional()
            }
        },
        async (args) => {
            const key = pickOne(args, ["overlayId", "name", "position"], "overlay")
            if (key === "overlayId") return runAndReport("id_select_overlay", { id: args.overlayId })
            if (key === "name") return runAndReport("name_select_overlay", { value: args.name })
            return runAndReport("index_select_overlay", { index: args.position })
        }
    )

    // ---------- SCRIPTURE ----------

    tool(
        ctx,
        "show_scripture",
        {
            title: "Show scripture",
            kind: "live",
            description:
                'Open a Bible passage in FreeShow and, by default, put it live. reference is either text like "John 3:16-18" or "Psalm 23" ' +
                '(English book names), or numbers "book.chapter.verses" like "43.3.16,17". Uses the Bible version open in FreeShow unless bibleId is given.',
            input: {
                reference: z.string(),
                bibleId: z.string().optional().describe("Id of a Bible version set up in FreeShow."),
                present: z.boolean().default(true).describe("false only opens it in the scripture drawer.")
            }
        },
        async ({ reference, bibleId, present }) => {
            const params: Record<string, unknown> = { reference, play: present }
            if (bibleId) params.id = bibleId
            return runAndReport("start_scripture", params)
        }
    )

    tool(
        ctx,
        "scripture_navigate",
        {
            title: "Next/previous scripture",
            kind: "live",
            description: "Move the live scripture to the next or previous verse(s).",
            input: { direction: z.enum(["next", "previous"]) }
        },
        async ({ direction }) => runAndReport(direction === "next" ? "scripture_next" : "scripture_previous")
    )

    // ---------- MEDIA ----------

    tool(
        ctx,
        "play_media",
        {
            title: "Play media",
            kind: "live",
            description:
                "Put an image or video on the output background, or show a PDF as slides. path is an absolute path on the FreeShow computer " +
                "(for type player, the online video id/URL known to FreeShow). Videos loop and are muted unless you say otherwise." +
                LOCK_NOTE,
            input: {
                path: z.string(),
                type: z.enum(["image", "video", "player"]).optional().describe("Normally detected from the file extension."),
                loop: z.boolean().optional(),
                muted: z.boolean().optional(),
                pdfPage: position("PDF page").optional()
            }
        },
        async ({ path, type, loop, muted, pdfPage }) => {
            const data: Record<string, unknown> = {}
            if (type) data.type = type
            if (loop !== undefined) data.loop = loop
            if (muted !== undefined) data.muted = muted
            const params: Record<string, unknown> = { path, data }
            if (pdfPage !== undefined) params.index = pdfPage
            return runAndReport("play_media", params)
        }
    )

    tool(
        ctx,
        "media_control",
        {
            title: "Control background video",
            kind: "live",
            description: "Control the background video: toggle play/pause, toggle loop, toggle mute, or seek to a time in seconds.",
            input: {
                action: z.enum(["toggle_play", "toggle_loop", "toggle_mute", "seek"]),
                seconds: z.number().min(0).optional().describe("Required for seek.")
            }
        },
        async ({ action, seconds }) => {
            if (action === "seek") {
                if (seconds === undefined) return fail("seconds is required for seek.")
                return runAndReport("video_seekto", { seconds })
            }
            const map = { toggle_play: "toggle_playing_media", toggle_loop: "toggle_media_loop", toggle_mute: "toggle_media_mute" } as const
            return runAndReport(map[action])
        }
    )

    // ---------- AUDIO ----------

    tool(
        ctx,
        "audio_control",
        {
            title: "Control audio",
            kind: "live",
            description:
                "Play, pause or stop an audio file (absolute path on the FreeShow computer), or seek the playing audio. " +
                "stop without a path stops all audio." +
                LOCK_NOTE,
            input: {
                action: z.enum(["play", "pause", "stop", "seek"]),
                path: z.string().optional(),
                seconds: z.number().min(0).optional().describe("Required for seek.")
            }
        },
        async ({ action, path, seconds }) => {
            if (action === "seek") {
                if (seconds === undefined) return fail("seconds is required for seek.")
                return runAndReport("audio_seekto", { seconds })
            }
            if (action === "stop" && !path) return runAndReport("clear_audio")
            if (!path) return fail(`path is required for ${action}.`)
            return runAndReport(action === "play" ? "play_audio" : action === "pause" ? "pause_audio" : "stop_audio", { path })
        }
    )

    tool(
        ctx,
        "set_volume",
        {
            title: "Set volume",
            kind: "live",
            description: "Set the volume (0-100) and/or mute state of FreeShow's main audio, or of another audio channel.",
            input: {
                volume: z.number().min(0).max(100).optional(),
                muted: z.boolean().optional(),
                channelId: z.string().optional().describe('Audio channel id. Defaults to "main".')
            }
        },
        async ({ volume, muted, channelId }) => {
            if (volume === undefined && muted === undefined) return fail("Give volume, muted, or both.")
            if (volume !== undefined) await client.run("change_volume", { volume: volume / 100, ...(channelId ? { channelId } : {}) })
            if (muted !== undefined) await client.run("mute", { value: muted, ...(channelId ? { id: channelId } : {}) })
            return json({ channel: channelId ?? "main", ...(volume !== undefined ? { volume } : {}), ...(muted !== undefined ? { muted } : {}) })
        }
    )

    tool(
        ctx,
        "list_playlists",
        { title: "List audio playlists", kind: "read", description: "List audio playlists and which one is playing." },
        async () => {
            const [playlists, playing] = await Promise.all([client.get<Record<string, any>>("get_playlists"), client.get<any>("get_playlist")])
            return json({
                playing: playing ? { id: playing.id, name: playing.name } : null,
                playlists: Object.entries(playlists || {}).map(([id, p]) => ({ id, name: p?.name ?? "", songCount: Array.isArray(p?.songs) ? p.songs.length : undefined }))
            })
        }
    )

    tool(
        ctx,
        "playlist_control",
        {
            title: "Control audio playlist",
            kind: "live",
            description: "Start an audio playlist by id or closest-match name, or skip to the next song of the playing one.",
            input: {
                playlistId: z.string().optional(),
                name: z.string().optional(),
                next: z.boolean().optional().describe("true to skip to the next song.")
            }
        },
        async (args) => {
            const key = pickOne(args, ["playlistId", "name", "next"], "playlist action")
            if (key === "playlistId") return runAndReport("start_playlist", { id: args.playlistId })
            if (key === "name") return runAndReport("name_start_playlist", { value: args.name })
            return runAndReport("playlist_next")
        }
    )

    // ---------- TIMERS ----------

    tool(
        ctx,
        "list_timers",
        { title: "List timers", kind: "read", description: "List timers (countdowns, clocks) with whether each is running, paused, and its current time." },
        async () => json((await client.get("get_timers")) ?? [])
    )

    tool(
        ctx,
        "timer_control",
        {
            title: "Control timer",
            kind: "live",
            description:
                "Start, pause or stop one timer (by id or closest-match name), pause or stop all timers, or set a timer's time in seconds (seek) " +
                "or add seconds to it (add, negative to subtract)." +
                LOCK_NOTE,
            input: {
                action: z.enum(["start", "pause", "stop", "pause_all", "stop_all", "seek", "add"]),
                timerId: z.string().optional(),
                name: z.string().optional(),
                seconds: z.number().optional()
            }
        },
        async ({ action, timerId, name, seconds }) => {
            if (action === "pause_all") await client.run("pause_timers")
            else if (action === "stop_all") await client.run("stop_timers")
            else if (action === "seek" || action === "add") {
                if (seconds === undefined) return fail(`seconds is required for ${action}.`)
                if (name) return fail("seek and add take timerId (or nothing, for the first active timer), not name.")
                await client.run(action === "seek" ? "timer_seekto" : "timer_seek_add", { seconds, ...(timerId ? { id: timerId } : {}) })
            } else {
                const key = pickOne({ timerId, name }, ["timerId", "name"], "timer")
                const byId = { start: "id_start_timer", pause: "id_pause_timer", stop: "id_stop_timer" } as const
                const byName = { start: "name_start_timer", pause: "name_pause_timer", stop: "name_stop_timer" } as const
                if (key === "timerId") await client.run(byId[action], { id: timerId })
                else await client.run(byName[action], { value: name })
            }
            await sleep(200)
            return json((await client.get("get_timers")) ?? [])
        }
    )

    // ---------- VARIABLES ----------

    tool(
        ctx,
        "list_variables",
        { title: "List variables", kind: "read", description: "List FreeShow variables (numbers, text, counters shown on slides via dynamic values)." },
        async () => json((await client.get("get_variables")) ?? [])
    )

    tool(
        ctx,
        "set_variable",
        {
            title: "Set variable",
            kind: "live",
            description:
                "Change a variable chosen by id or closest-match name. Give value to set it (number or text), or operation: " +
                "increment/decrement (by value or the variable's step), toggle (enabled on/off), randomize, reset, next/previous (text sets).",
            input: {
                variableId: z.string().optional(),
                name: z.string().optional(),
                value: z.union([z.string(), z.number(), z.boolean()]).optional(),
                operation: z.enum(["set", "increment", "decrement", "toggle", "randomize", "reset", "next", "previous"]).default("set")
            }
        },
        async ({ variableId, name, value, operation }) => {
            pickOne({ variableId, name }, ["variableId", "name"], "variable")
            const params: Record<string, unknown> = variableId ? { id: variableId } : { name }
            if (operation === "set") {
                if (value === undefined) return fail("value is required for set.")
                params.key = "value"
                params.value = value
            } else if (operation === "toggle") {
                params.key = "enabled"
            } else if (operation === "increment" || operation === "decrement") {
                params.variableAction = operation
                if (value !== undefined) params.value = value
            } else {
                params.key = operation
            }
            await client.run("change_variable", params)
            await sleep(150)
            const v = await client.get("get_variable", variableId ? { id: variableId } : { name })
            return json(v ?? { changed: true })
        }
    )

    // ---------- ACTIONS ----------

    tool(
        ctx,
        "list_actions",
        { title: "List actions", kind: "read", description: "List the custom actions (macros) set up in FreeShow." },
        async () => json((await client.get("get_actions")) ?? [])
    )

    tool(
        ctx,
        "run_action",
        {
            title: "Run action",
            kind: "live",
            description: "Run a custom FreeShow action (macro) by id or closest-match name. Actions can do anything FreeShow can, so check what it does with the user if unsure.",
            input: { actionId: z.string().optional(), name: z.string().optional() }
        },
        async (args) => {
            const key = pickOne(args, ["actionId", "name"], "action")
            return runAndReport(key === "actionId" ? "run_action" : "name_run_action", key === "actionId" ? { id: args.actionId } : { value: args.name })
        }
    )

    // ---------- OUTPUT ----------

    tool(
        ctx,
        "output_control",
        {
            title: "Control outputs",
            kind: "live",
            description:
                "Show or hide the output windows (the projector/screen windows), or lock/unlock output so nothing changes on screen. " +
                "Omit `on` to toggle.",
            input: {
                target: z.enum(["windows", "lock"]),
                on: z.boolean().optional()
            }
        },
        async ({ target, on }) => {
            if (target === "windows") await client.run("toggle_output_windows", on === undefined ? {} : { value: on })
            else await client.run("lock_output", on === undefined ? {} : { value: on })
            return json({ target, on: on ?? "toggled" })
        }
    )

    tool(
        ctx,
        "set_transition",
        {
            title: "Set transition",
            kind: "live",
            description: "Set the default transition for text (slides) or media (backgrounds).",
            input: {
                target: z.enum(["text", "media"]).default("text"),
                type: z.enum(["none", "blur", "fade", "crossfade", "fly", "scale", "slide", "spin"]).default("fade"),
                durationMs: z.number().int().min(0).max(20000).default(500),
                easing: z.string().default("sine").describe('Easing name, e.g. "sine", "linear", "cubic", "quad", "back", "elastic".')
            }
        },
        async ({ target, type, durationMs, easing }) => {
            await client.run("change_transition", { id: target, type, duration: durationMs, easing })
            return json({ target, type, durationMs, easing })
        }
    )

    tool(
        ctx,
        "set_output_style",
        {
            title: "Set output style",
            kind: "live",
            description: "Switch the style (look: background, text template, aspect) of an output, or of all outputs when outputId is omitted.",
            input: { styleId: z.string(), outputId: z.string().optional() }
        },
        async ({ styleId, outputId }) => {
            await client.run("change_output_style", outputId ? { styleId, outputId } : { styleId })
            return json({ styleId, outputId: outputId ?? "all" })
        }
    )
}
