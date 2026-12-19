import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface Received {
    action: string
    [key: string]: unknown
}

/**
 * A stand-in for FreeShow's REST listener that copies its wire behaviour:
 * POST / with {action, ...params}; `get_*` answers `{...request, data}`; everything else 204;
 * 401 when a password is set and the bearer token does not match.
 */
export class MockFreeShow {
    received: Received[] = []
    password = ""
    shows: Record<string, any> = {}
    showsCache: Record<string, any> = {}
    projects: Record<string, any> = {}
    output: any = null
    private server: Server | undefined

    async start(): Promise<number> {
        this.server = createServer((req, res) => {
            let body = ""
            req.on("data", (c) => (body += c))
            req.on("end", () => {
                if (this.password && req.headers.authorization !== `Bearer ${this.password}`) {
                    res.writeHead(401, { "Content-Type": "application/json" })
                    res.end(JSON.stringify({ status: 401, error: "Unauthorized" }))
                    return
                }
                const data = JSON.parse(body || "{}") as Received
                this.received.push(data)
                const value = this.handle(data)
                if (!data.action.startsWith("get_") || value === undefined) {
                    res.writeHead(204)
                    res.end()
                    return
                }
                res.writeHead(200, { "Content-Type": "application/json" })
                res.end(JSON.stringify({ ...data, data: value }))
            })
        })
        await new Promise<void>((r) => this.server!.listen(0, "127.0.0.1", r))
        return (this.server!.address() as AddressInfo).port
    }

    async stop() {
        await new Promise<void>((r) => this.server?.close(() => r()))
    }

    actions() {
        return this.received.map((r) => r.action)
    }

    last(action: string) {
        return [...this.received].reverse().find((r) => r.action === action)
    }

    addShow(id: string, show: any) {
        this.showsCache[id] = show
        this.shows[id] = { name: show.name, category: show.category ?? null, timestamps: show.timestamps ?? { created: 1, modified: 1 } }
    }

    private handle(d: any): unknown {
        switch (d.action) {
            case "get_shows":
                return this.shows
            case "get_show":
                return this.showsCache[d.id]
            case "get_projects":
                return this.projects
            case "get_project":
                return this.projects[d.id]
            case "get_categories":
                return { song: { name: "Songs" } }
            case "get_plain_text":
                return { id: d.id, value: "[Verse]\nhello" }
            case "get_output":
                return this.output
            case "get_output_slide_text":
                return "Amazing grace"
            case "get_output_group_name":
                return "Verse"
            case "get_cleared":
                return { all: false, background: true, slide: false, overlays: true, audio: true, slideTimers: true }
            case "get_playing_audio_data":
                return undefined
            case "get_slide_thumbnail":
                return "data:image/jpeg;base64,QUJD"
            case "get_timers":
                return []
            case "create_show": {
                const lines = String(d.text).split("\n\n")
                const slides: Record<string, any> = {}
                const layoutSlides: any[] = []
                lines.forEach((t, i) => {
                    slides["s" + i] = { group: "Verse", items: [{ lines: [{ text: [{ value: t }] }] }] }
                    layoutSlides.push({ id: "s" + i })
                })
                this.addShow(d.id, { name: d.name || "New", category: d.category ?? null, settings: { activeLayout: "L" }, layouts: { L: { name: "Default", slides: layoutSlides } }, slides, meta: {} })
                return undefined
            }
            case "create_project":
                this.projects[d.id] = { name: d.name, parent: "/", created: 1, shows: [] }
                return undefined
            case "add_to_project":
                this.projects[d.projectId]?.shows.push({ ...(d.data || {}), id: d.id })
                return undefined
            case "remove_project_item":
                // the real API subtracts one from `index`
                this.projects[d.id]?.shows.splice(d.index - 1, 1)
                return undefined
            default:
                return undefined
        }
    }
}

export function sampleShow() {
    return {
        name: "Amazing Grace",
        category: "song",
        settings: { activeLayout: "L1", template: null },
        timestamps: { created: 1, modified: 2 },
        meta: { author: "John Newton", CCLI: "" },
        layouts: {
            L1: { name: "Default", slides: [{ id: "v1" }, { id: "c1", disabled: true }, { id: "v1" }] },
            L2: { name: "Short", slides: [{ id: "c1" }] }
        },
        slides: {
            v1: { group: "Verse", globalGroup: "verse", children: ["v1b"], items: [{ lines: [{ text: [{ value: "Amazing grace" }] }, { text: [{ value: "how " }, { value: "sweet" }] }] }] },
            v1b: { group: null, items: [{ lines: [{ text: [{ value: "the sound" }] }] }] },
            c1: { group: "Chorus", globalGroup: "chorus", notes: "sing softly", items: [{ lines: [{ text: [{ value: "My chains are gone" }] }] }] }
        }
    }
}
