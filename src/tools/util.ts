import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { z } from "zod"
import type { FreeShowClient } from "../client.js"
import { FreeShowError } from "../client.js"

export interface ToolContext {
    server: McpServer
    client: FreeShowClient
}

type Shape = z.ZodRawShape

export type ToolKind =
    /** Reads data, changes nothing. */
    | "read"
    /** Changes what is on the live output or app state, but can be undone by another call. */
    | "live"
    /** Creates or edits saved content. */
    | "write"
    /** Deletes or overwrites saved content. */
    | "destructive"

const ANNOTATIONS: Record<ToolKind, { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean }> = {
    read: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    live: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    write: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    destructive: { readOnlyHint: false, destructiveHint: true, idempotentHint: false }
}

export function text(value: string): CallToolResult {
    return { content: [{ type: "text", text: value }] }
}

export function json(value: unknown): CallToolResult {
    return text(value === undefined ? "null" : JSON.stringify(value, null, 2))
}

export function fail(message: string): CallToolResult {
    return { content: [{ type: "text", text: message }], isError: true }
}

/** Registers a tool whose handler errors are reported back to the model instead of crashing the call. */
export function tool<S extends Shape>(
    ctx: ToolContext,
    name: string,
    opts: { title: string; description: string; kind: ToolKind; input?: S },
    handler: (args: z.infer<z.ZodObject<S>>) => Promise<CallToolResult>
) {
    const cb = async (args: unknown) => {
        try {
            return await handler((args ?? {}) as z.infer<z.ZodObject<S>>)
        } catch (err) {
            if (err instanceof FreeShowError) return fail(err.message)
            return fail(`Unexpected error: ${(err as Error)?.message ?? String(err)}`)
        }
    }

    ctx.server.registerTool(
        name,
        {
            title: opts.title,
            description: opts.description,
            inputSchema: (opts.input ?? {}) as S,
            annotations: { title: opts.title, ...ANNOTATIONS[opts.kind], openWorldHint: false }
        },
        cb as never
    )
}

/** Exactly one of the given keys must be set. */
export function pickOne<T extends Record<string, unknown>>(args: T, keys: (keyof T)[], what: string): keyof T {
    const set = keys.filter((k) => args[k] !== undefined && args[k] !== "")
    if (set.length !== 1) throw new FreeShowError(`Give exactly one of ${keys.map(String).join(", ")} to choose the ${what}.`, "protocol")
    return set[0]
}

export function newId(length = 11): string {
    const chars = "abcdefghijklmnopqrstuvwxyz0123456789"
    let id = ""
    for (let i = 0; i < length; i++) id += chars[Math.floor(Math.random() * chars.length)]
    return id
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Polls until `fn` returns a value other than undefined/null, or gives up. */
export async function waitFor<T>(fn: () => Promise<T | undefined | null>, { tries = 10, delayMs = 150 } = {}): Promise<T | undefined> {
    for (let i = 0; i < tries; i++) {
        const value = await fn()
        if (value !== undefined && value !== null) return value
        await sleep(delayMs)
    }
    return undefined
}

export const position = (what: string) => z.number().int().min(1).describe(`1-based position of the ${what} (the first one is 1).`)
