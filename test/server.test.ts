import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { FreeShowClient, FreeShowError } from "../src/client.js"
import { type Config, loadConfig, parseToolsets, restUrl } from "../src/config.js"
import { layoutSlides } from "../src/format.js"
import { createServer } from "../src/server.js"
import { snippet } from "../src/setup.js"
import { MockFreeShow, sampleShow } from "./mockFreeShow.js"

/* eslint-disable @typescript-eslint/no-explicit-any */

let mock: MockFreeShow
let config: Config

async function connect(toolsets = "all") {
    const server = createServer({ ...config, toolsets: parseToolsets(toolsets) })
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: "test", version: "1.0.0" })
    await Promise.all([server.connect(a), client.connect(b)])
    return client
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
    const res: any = await client.callTool({ name, arguments: args })
    const textPart = res.content.find((c: any) => c.type === "text")
    return { res, isError: !!res.isError, text: textPart?.text as string, data: textPart && !res.isError ? JSON.parse(textPart.text) : undefined }
}

beforeEach(async () => {
    mock = new MockFreeShow()
    const port = await mock.start()
    config = { host: "127.0.0.1", port: port - 1, toolsets: ["authoring", "control"], timeoutMs: 2000 }
})

afterEach(async () => {
    await mock.stop()
})

describe("config", () => {
    it("defaults to FreeShow's ports and both toolsets", () => {
        const c = loadConfig([], {})
        expect(restUrl(c)).toBe("http://127.0.0.1:5506/")
        expect(c.toolsets).toEqual(["authoring", "control"])
    })

    it("reads flags over env", () => {
        const c = loadConfig(["--host", "10.0.0.5", "--port=6000", "--toolsets", "control"], { FREESHOW_HOST: "x", FREESHOW_PASSWORD: "pw" })
        expect(restUrl(c)).toBe("http://10.0.0.5:6001/")
        expect(c.password).toBe("pw")
        expect(c.toolsets).toEqual(["control"])
    })

    it("ignores blank values and unfilled extension placeholders", () => {
        const c = loadConfig([], { FREESHOW_PASSWORD: "${user_config.password}", FREESHOW_PORT: "", FREESHOW_TOOLSETS: "  " })
        expect(c.password).toBeUndefined()
        expect(c.port).toBe(5505)
        expect(c.toolsets).toEqual(["authoring", "control"])
    })

    it("rejects unknown toolsets and bad ports", () => {
        expect(() => parseToolsets("authoring,nope")).toThrow(/nope/)
        expect(() => loadConfig(["--port", "99999"], {})).toThrow(/port/)
        expect(parseToolsets("all")).toEqual(["authoring", "control", "advanced"])
    })
})

describe("FreeShowClient", () => {
    it("unwraps get_ responses and returns undefined for 204", async () => {
        mock.addShow("a", sampleShow())
        const c = new FreeShowClient(config)
        expect(Object.keys((await c.get<any>("get_shows"))!)).toEqual(["a"])
        expect(await c.request("next_slide")).toBeUndefined()
        expect(mock.received.at(-1)).toEqual({ action: "next_slide" })
    })

    it("sends the password as a bearer token and explains 401", async () => {
        mock.password = "secret"
        await expect(new FreeShowClient(config).get("get_shows")).rejects.toMatchObject({ kind: "auth" })
        await expect(new FreeShowClient({ ...config, password: "secret" }).get("get_shows")).resolves.toEqual({})
    })

    it("explains connection failures", async () => {
        const c = new FreeShowClient({ ...config, port: 1, restPort: 1 })
        const err = await c.run("next_slide").catch((e) => e)
        expect(err).toBeInstanceOf(FreeShowError)
        expect(err.message).toMatch(/Settings > Connection > API/)
    })
})

describe("format", () => {
    it("flattens layouts like FreeShow, with 1-based numbers and child slides", () => {
        const slides = layoutSlides(sampleShow())
        expect(slides.map((s) => [s.number, s.id, s.group, s.isChild])).toEqual([
            [1, "v1", "Verse", false],
            [2, "v1b", "Verse", true],
            [3, "c1", "Chorus", false],
            [4, "v1", "Verse", false],
            [5, "v1b", "Verse", true]
        ])
        expect(slides[0].text).toBe("Amazing grace\nhow sweet")
        expect(slides[2].disabled).toBe(true)
        expect(slides[2].notes).toBe("sing softly")
    })
})

describe("toolsets", () => {
    it("registers only the requested tools", async () => {
        const names = async (t: string) => (await (await connect(t)).listTools()).tools.map((x) => x.name)

        const authoring = await names("authoring")
        expect(authoring).toContain("create_show")
        expect(authoring).toContain("list_shows")
        expect(authoring).not.toContain("next_slide")

        const control = await names("control")
        expect(control).toContain("next_slide")
        expect(control).toContain("get_show")
        expect(control).not.toContain("create_show")
        expect(control).not.toContain("run_freeshow_action")

        expect(await names("all")).toContain("run_freeshow_action")
    })

    it("marks tools with honest annotations", async () => {
        const tools = (await (await connect("all")).listTools()).tools
        const by = (n: string) => tools.find((t) => t.name === n)!.annotations!
        expect(by("list_shows").readOnlyHint).toBe(true)
        expect(by("delete_show").destructiveHint).toBe(true)
        expect(by("next_slide").readOnlyHint).toBe(false)
    })
})

describe("authoring tools", () => {
    it("create_show sends a generated id and returns the new show", async () => {
        const client = await connect()
        const { data, isError } = await call(client, "create_show", { text: "one\n\ntwo", name: "Test Song", category: "song" })
        expect(isError).toBe(false)
        const sent = mock.last("create_show")!
        expect(sent).toMatchObject({ text: "one\n\ntwo", name: "Test Song", category: "song" })
        expect(typeof sent.id).toBe("string")
        expect(data.id).toBe(sent.id)
        expect(data.created).toBe(true)
        expect(data.slides.map((s: any) => s.text)).toEqual(["one", "two"])
    })

    it("create_show with overwrite reuses the id of the show with that name", async () => {
        mock.addShow("existing", sampleShow())
        const client = await connect()
        const { data } = await call(client, "create_show", { text: "new words", name: "Amazing Grace", overwrite: true })
        expect(mock.last("create_show")!.id).toBe("existing")
        expect(data.replaced).toBe(true)
    })

    it("get_show summarizes, and fails fast for unknown ids", async () => {
        mock.addShow("a", sampleShow())
        const client = await connect()
        const { data } = await call(client, "get_show", { showId: "a" })
        expect(data.name).toBe("Amazing Grace")
        expect(data.layouts).toHaveLength(2)
        expect(data.slides).toHaveLength(5)
        expect(data.meta).toEqual({ author: "John Newton" })

        const missing = await call(client, "get_show", { showId: "nope" })
        expect(missing.isError).toBe(true)
        expect(mock.actions()).not.toContain("get_show_nope")
        expect(mock.received.filter((r) => r.action === "get_show" && r.id === "nope")).toHaveLength(0)
    })

    it("project round trip: create, add show, add section, remove", async () => {
        mock.addShow("a", sampleShow())
        const client = await connect()
        const created = await call(client, "create_project", { name: "Sunday" })
        const projectId = created.data.project.id

        await call(client, "add_to_project", { projectId, itemId: "a" })
        const withSection = await call(client, "add_to_project", { projectId, type: "section", name: "Welcome" })
        expect(withSection.data.items.map((i: any) => [i.position, i.type, i.name])).toEqual([
            [1, "show", "Amazing Grace"],
            [2, "section", "Welcome"]
        ])

        const removed = await call(client, "remove_project_item", { projectId, position: 1 })
        expect(mock.last("remove_project_item")).toMatchObject({ id: projectId, index: 1 })
        expect(removed.data.items).toHaveLength(1)

        const outOfRange = await call(client, "remove_project_item", { projectId, position: 5 })
        expect(outOfRange.isError).toBe(true)
    })

    it("move_group converts 1-based positions to FreeShow's 0-based group indexes", async () => {
        mock.addShow("a", sampleShow())
        const client = await connect()
        await call(client, "move_group", { showId: "a", from: 1, to: 2 })
        expect(mock.last("rearrange_groups")).toMatchObject({ showId: "a", from: 0, to: 1 })
    })

    it("transpose_show repeats the step per semitone", async () => {
        mock.addShow("a", sampleShow())
        const client = await connect()
        await call(client, "transpose_show", { showId: "a", semitones: -2 })
        expect(mock.actions().filter((a) => a === "transpose_show_down")).toHaveLength(2)
    })
})

describe("control tools", () => {
    it("get_live_status reports 1-based slide numbers and show names", async () => {
        mock.addShow("a", sampleShow())
        mock.output = { slide: { id: "a", layout: "L1", index: 2 }, overlays: ["logo"] }
        const client = await connect()
        const { data } = await call(client, "get_live_status")
        expect(data.slide).toMatchObject({ showId: "a", showName: "Amazing Grace", slideNumber: 3, group: "Verse", text: "Amazing grace" })
        expect(data.overlays).toEqual(["logo"])
        expect(data.background).toBeNull()
    })

    it("go_to_slide passes the 1-based number straight through (FreeShow subtracts one)", async () => {
        const client = await connect()
        await call(client, "go_to_slide", { slideNumber: 3, showId: "a" })
        expect(mock.last("index_select_slide")).toMatchObject({ index: 3, showId: "a" })
    })

    it("requires exactly one selector", async () => {
        const client = await connect()
        const none = await call(client, "show_overlay", {})
        expect(none.isError).toBe(true)
        const two = await call(client, "show_overlay", { name: "x", overlayId: "y" })
        expect(two.isError).toBe(true)
        await call(client, "show_overlay", { name: "Lower third" })
        expect(mock.last("name_select_overlay")).toMatchObject({ value: "Lower third" })
    })

    it("maps clear layers and volume", async () => {
        const client = await connect()
        await call(client, "clear_output", { layer: "background" })
        await call(client, "set_volume", { volume: 40, muted: false })
        expect(mock.actions()).toContain("clear_background")
        expect(mock.last("change_volume")).toMatchObject({ volume: 0.4 })
        expect(mock.last("mute")).toMatchObject({ value: false })
    })

    it("get_slide_image returns an image block", async () => {
        const client = await connect()
        const { res } = await call(client, "get_slide_image", { showId: "a", slideNumber: 2 })
        expect(res.content[0]).toEqual({ type: "image", data: "QUJD", mimeType: "image/jpeg" })
        expect(mock.last("get_slide_thumbnail")).toMatchObject({ showId: "a", index: 2 })
    })

    it("reports FreeShow being offline as a tool error, not a crash", async () => {
        await mock.stop()
        const client = await connect()
        const { isError, text } = await call(client, "next_slide")
        expect(isError).toBe(true)
        expect(text).toMatch(/Could not reach FreeShow/)
        mock = new MockFreeShow()
        await mock.start()
    })
})

describe("setup", () => {
    it("prints client configs with only non-default env", () => {
        const c = loadConfig(["--password", "pw"], {})
        const desktop = JSON.parse(snippet("claude-desktop", c, "freeshow"))
        expect(desktop.mcpServers.freeshow.env).toEqual({ FREESHOW_PASSWORD: "pw" })
        expect(desktop.mcpServers.freeshow.args).toContain("freeshow-mcp")
        expect(snippet("claude-code", c, "freeshow")).toMatch(/^claude mcp add freeshow .*-e FREESHOW_PASSWORD=pw -- /)
        expect(JSON.parse(snippet("vscode", loadConfig([], {}), "fs")).servers.fs.type).toBe("stdio")
    })
})
