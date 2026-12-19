import { type Config, restUrl } from "./config.js"

export class FreeShowError extends Error {
    constructor(
        message: string,
        readonly kind: "connection" | "auth" | "timeout" | "http" | "protocol"
    ) {
        super(message)
        this.name = "FreeShowError"
    }
}

export type Params = Record<string, unknown>

/**
 * Thin client for FreeShow's REST API.
 *
 * FreeShow accepts `POST /` with `{ "action": "<id>", ...params }`.
 * Only actions whose id starts with `get_` send data back: FreeShow wraps the
 * value as `{ ...request, data: <value> }`. Every other action answers 204.
 *
 * Note: any `index` parameter is 1-based at the API (FreeShow subtracts one).
 */
export class FreeShowClient {
    readonly url: string

    constructor(private readonly config: Config) {
        this.url = restUrl(config)
    }

    /** Runs an action that returns nothing. */
    async run(action: string, params: Params = {}): Promise<void> {
        await this.request(action, params)
    }

    /** Runs a `get_*` action and returns its value (undefined if FreeShow had nothing to return). */
    async get<T = unknown>(action: `get_${string}`, params: Params = {}): Promise<T | undefined> {
        const body = await this.request(action, params)
        if (body === undefined) return undefined
        if (body && typeof body === "object" && "data" in body) return (body as { data: T }).data
        return body as T
    }

    /** Sends any action and returns the raw response body (undefined for 204). */
    async request(action: string, params: Params = {}): Promise<unknown> {
        const headers: Record<string, string> = { "Content-Type": "application/json" }
        if (this.config.password) headers.Authorization = `Bearer ${this.config.password}`

        let res: Response
        try {
            res = await fetch(this.url, {
                method: "POST",
                headers,
                body: JSON.stringify({ ...params, action }),
                signal: AbortSignal.timeout(this.config.timeoutMs)
            })
        } catch (err) {
            const e = err as Error & { cause?: { code?: string } }
            if (e.name === "TimeoutError" || e.name === "AbortError") {
                throw new FreeShowError(`FreeShow did not answer "${action}" within ${this.config.timeoutMs} ms.`, "timeout")
            }
            const code = e.cause?.code ? ` (${e.cause.code})` : ""
            throw new FreeShowError(
                `Could not reach FreeShow at ${this.url}${code}. Check that FreeShow is running and that the API is turned on ` +
                    `in FreeShow under Settings > Connection > API, and that the host and port match.`,
                "connection"
            )
        }

        if (res.status === 401) {
            throw new FreeShowError("FreeShow refused the request (401 Unauthorized). Set FREESHOW_PASSWORD to the API password configured in FreeShow.", "auth")
        }
        if (res.status === 204) return undefined
        if (!res.ok) {
            const text = await res.text().catch(() => "")
            throw new FreeShowError(`FreeShow answered "${action}" with HTTP ${res.status}${text ? `: ${text.slice(0, 300)}` : ""}`, "http")
        }

        const text = await res.text()
        if (!text) return undefined
        try {
            return JSON.parse(text)
        } catch {
            throw new FreeShowError(`FreeShow sent a response to "${action}" that is not JSON.`, "protocol")
        }
    }
}
