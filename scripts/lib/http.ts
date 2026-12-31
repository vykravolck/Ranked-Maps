/**
 * Shared HTTP utilities for index builder scripts.
 *
 * Provides consistent User-Agent headers, request timeouts, retry backoff with
 * shared `Retry-After` rate-limit coordination across concurrent workers, and
 * deterministic object key sorting for stable diffs between CI runs.
 */

export const USER_AGENT = "vykra-ranked-maps/1.0 (+https://github.com/vykravolck/Ranked-Maps)";

export const DEFAULT_JSON_HEADERS: Readonly<Record<string, string>> = {
    "User-Agent": USER_AGENT,
    Accept: "application/json",
};

/** Promise-based delay helper for polite API pacing and retry backoff. */
export const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

/** Returns a shallow copy of a record with lexicographically sorted keys for deterministic JSON output. */
export function sortRecordKeys<T>(record: Record<string, T>): Record<string, T> {
    return Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
}

/** Parses an HTTP `Retry-After` header (delta-seconds or HTTP-date) into milliseconds. */
export function parseRetryAfterMs(header: string | null): number | null {
    if (!header) return null;
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds * 1000);
    const dateMs = Date.parse(header);
    if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
    return null;
}

export interface JsonClientOptions {
    /** Per-request timeout in milliseconds. */
    timeoutMs: number;
    /** Delay sequence (ms) between retries on 429, 5xx, or transient network errors. */
    retryDelaysMs: readonly number[];
}

export interface FetchJsonOptions {
    /** When true, HTTP 404 resolves to `null` instead of throwing. */
    allowNotFound?: boolean;
}

/**
 * Resilient JSON HTTP client with a shared rate-limit cooldown across concurrent workers.
 *
 * Always returns `unknown` so callers explicitly validate external API payloads at the boundary.
 */
export class ResilientJsonClient {
    private readonly timeoutMs: number;
    private readonly retryDelaysMs: readonly number[];
    private sharedCooldownUntil = 0;

    constructor(options: JsonClientOptions) {
        this.timeoutMs = options.timeoutMs;
        this.retryDelaysMs = options.retryDelaysMs;
    }

    private async waitForCooldown(): Promise<void> {
        const remaining = this.sharedCooldownUntil - Date.now();
        if (remaining > 0) await sleep(remaining);
    }

    /** Fetches and parses a JSON endpoint with timeout, retries, and 429 cooldown handling. */
    async getJson(url: string, options: FetchJsonOptions = {}): Promise<unknown> {
        let lastError: unknown;

        for (let attempt = 0; attempt <= this.retryDelaysMs.length; attempt++) {
            await this.waitForCooldown();
            try {
                const res = await fetch(url, {
                    headers: DEFAULT_JSON_HEADERS,
                    signal: AbortSignal.timeout(this.timeoutMs),
                });

                if (options.allowNotFound && res.status === 404) return null;
                if (res.ok) return (await res.json()) as unknown;

                const snippet = (await res.text()).replace(/\s+/g, " ").slice(0, 200);
                const cfRay = res.headers.get("cf-ray");
                const server = res.headers.get("server");
                const detail = cfRay ? ` (server: ${server ?? "?"}, cf-ray: ${cfRay})` : "";

                if (res.status === 429) {
                    const fallbackMs = this.retryDelaysMs[attempt] ?? 30_000;
                    const retryMs = parseRetryAfterMs(res.headers.get("retry-after")) ?? fallbackMs;
                    this.sharedCooldownUntil = Math.max(this.sharedCooldownUntil, Date.now() + retryMs);
                    lastError = new Error(`HTTP 429 for ${url}${detail} (retry in ${retryMs}ms)`);
                    if (attempt < this.retryDelaysMs.length) continue;
                } else if (res.status >= 500) {
                    lastError = new Error(`HTTP ${res.status} for ${url}${detail}: ${snippet}`);
                    if (attempt < this.retryDelaysMs.length) {
                        await sleep(this.retryDelaysMs[attempt]);
                        continue;
                    }
                } else {
                    // Non-rate-limit 4xx errors will not succeed on retry.
                    throw new Error(`HTTP ${res.status} for ${url}${detail}: ${snippet}`);
                }
            } catch (err) {
                // Propagate terminal 4xx errors immediately instead of retrying.
                if (err instanceof Error && /^HTTP 4(?!29)\d\d /.test(err.message)) {
                    throw err;
                }
                lastError = err;
                if (attempt < this.retryDelaysMs.length) {
                    await sleep(this.retryDelaysMs[attempt]);
                    continue;
                }
            }
        }

        throw lastError instanceof Error ? lastError : new Error(String(lastError));
    }

    /**
     * Tries multiple mirror hosts in order for a given API path and returns the first
     * successful JSON payload, collecting per-host diagnostics if all mirrors fail.
     */
    async getJsonFromHosts(hosts: readonly string[], path: string): Promise<unknown> {
        const errors: string[] = [];
        for (const host of hosts) {
            try {
                return await this.getJson(`${host}${path}`);
            } catch (err) {
                errors.push(`${host}: ${err instanceof Error ? err.message : String(err)}`);
            }
        }
        throw new Error(`All hosts failed for ${path}:\n  ${errors.join("\n  ")}`);
    }
}
