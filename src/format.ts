/**
 * Helpers that turn FreeShow's internal JSON into compact summaries a model can read.
 * FreeShow objects can be very large (styles, timestamps, media settings), so tools
 * return these summaries by default and offer the raw data on request.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface SlideSummary {
    /** 1-based position in the layout, the number the slide-selection tools take. */
    number: number
    id: string
    group: string
    /** true for a sub-slide that belongs to the group before it. */
    isChild: boolean
    disabled?: boolean
    text: string
    notes?: string
}

export function itemText(item: any): string {
    if (!item || !Array.isArray(item.lines)) return ""
    return item.lines
        .map((line: any) => (Array.isArray(line?.text) ? line.text.map((t: any) => t?.value ?? "").join("") : ""))
        .join("\n")
}

export function slideText(slide: any): string {
    if (!slide || !Array.isArray(slide.items)) return ""
    return slide.items
        .map(itemText)
        .filter((t: string) => t.trim())
        .join("\n")
}

/** Flattens a layout the same way FreeShow does: each group, followed by its child slides. */
export function layoutSlides(show: any, layoutId?: string): SlideSummary[] {
    const id = layoutId || show?.settings?.activeLayout
    const layout = show?.layouts?.[id]
    if (!layout || !Array.isArray(layout.slides)) return []

    const slides = show.slides || {}
    const out: SlideSummary[] = []

    for (const ref of layout.slides) {
        const parent = slides[ref.id]
        if (!parent) continue
        const group = parent.group || parent.globalGroup || ""

        out.push({
            number: out.length + 1,
            id: ref.id,
            group,
            isChild: false,
            ...(ref.disabled ? { disabled: true } : {}),
            text: slideText(parent),
            ...(parent.notes ? { notes: parent.notes } : {})
        })

        for (const childId of parent.children || []) {
            const child = slides[childId]
            if (!child) continue
            const disabled = ref.disabled || ref.children?.[childId]?.disabled
            out.push({
                number: out.length + 1,
                id: childId,
                group,
                isChild: true,
                ...(disabled ? { disabled: true } : {}),
                text: slideText(child),
                ...(child.notes ? { notes: child.notes } : {})
            })
        }
    }

    return out
}

export function summarizeShow(id: string, show: any, layoutId?: string) {
    const activeLayout = layoutId || show?.settings?.activeLayout
    const meta = Object.fromEntries(Object.entries(show?.meta || {}).filter(([, v]) => v !== "" && v !== undefined && v !== null))

    return {
        id,
        name: show?.name ?? "",
        category: show?.category ?? null,
        ...(show?.locked ? { locked: true } : {}),
        ...(show?.private ? { private: true } : {}),
        ...(show?.reference?.type ? { type: show.reference.type } : {}),
        template: show?.settings?.template ?? null,
        ...(Object.keys(meta).length ? { meta } : {}),
        layouts: Object.entries(show?.layouts || {}).map(([lid, l]: [string, any]) => ({
            id: lid,
            name: l?.name ?? "",
            active: lid === show?.settings?.activeLayout,
            slideCount: Array.isArray(l?.slides) ? l.slides.length : 0
        })),
        layoutId: activeLayout,
        groups: Object.entries(show?.slides || {})
            .filter(([, s]: [string, any]) => s?.group !== null && s?.group !== undefined)
            .map(([sid, s]: [string, any]) => ({ id: sid, name: s.group || s.globalGroup || "", globalGroup: s.globalGroup || undefined })),
        slides: layoutSlides(show, activeLayout)
    }
}

export function summarizeShowList(shows: Record<string, any>, opts: { query?: string; category?: string; limit?: number } = {}) {
    const q = opts.query?.toLowerCase().trim()
    const all = Object.entries(shows || {})
        .filter(([, s]) => s && !s.private)
        .map(([id, s]) => ({
            id,
            name: s.name ?? "",
            category: s.category ?? null,
            modified: s.timestamps?.modified ?? s.timestamps?.created ?? null,
            ...(s.quickAccess?.number !== undefined ? { number: s.quickAccess.number } : {})
        }))
        .filter((s) => !opts.category || s.category === opts.category)
        .filter((s) => !q || s.name.toLowerCase().includes(q) || s.id.toLowerCase() === q)
        .sort((a, b) => {
            if (q) {
                // exact and prefix matches first
                const rank = (n: string) => (n.toLowerCase() === q ? 0 : n.toLowerCase().startsWith(q) ? 1 : 2)
                const d = rank(a.name) - rank(b.name)
                if (d) return d
            }
            return a.name.localeCompare(b.name)
        })

    const limit = opts.limit ?? 50
    return { total: all.length, returned: Math.min(all.length, limit), shows: all.slice(0, limit) }
}

export function summarizeProjectItem(item: any, index: number, shows: Record<string, any> = {}) {
    const type = item?.type || "show"
    const name = item?.name || (type === "show" ? shows[item?.id]?.name : undefined) || (typeof item?.id === "string" ? item.id.split(/[\\/]/).pop() : "")
    return {
        position: index + 1,
        id: item?.id,
        type,
        name,
        ...(item?.layout ? { layout: item.layout } : {}),
        ...(item?.played ? { played: true } : {}),
        ...(item?.notes ? { notes: item.notes } : {})
    }
}

export function summarizeProject(id: string, project: any, shows: Record<string, any> = {}) {
    return {
        id,
        name: project?.name ?? "",
        parent: project?.parent ?? "/",
        ...(project?.archived ? { archived: true } : {}),
        created: project?.created ?? null,
        modified: project?.modified ?? null,
        items: (project?.shows || []).map((item: any, i: number) => summarizeProjectItem(item, i, shows))
    }
}

export function summarizeProjectList(projects: Record<string, any>, opts: { query?: string; includeArchived?: boolean; limit?: number } = {}) {
    const q = opts.query?.toLowerCase().trim()
    const all = Object.entries(projects || {})
        .filter(([, p]) => p && !p.deleted)
        .filter(([, p]) => opts.includeArchived || !p.archived)
        .map(([id, p]) => ({
            id,
            name: p.name ?? "",
            itemCount: Array.isArray(p.shows) ? p.shows.length : 0,
            modified: p.modified ?? p.created ?? null,
            ...(p.archived ? { archived: true } : {})
        }))
        .filter((p) => !q || p.name.toLowerCase().includes(q))
        .sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0))

    const limit = opts.limit ?? 50
    return { total: all.length, returned: Math.min(all.length, limit), projects: all.slice(0, limit) }
}

export function nameMap(record: Record<string, any> | undefined) {
    return Object.entries(record || {}).map(([id, v]) => ({ id, name: v?.name ?? "" }))
}
