/**
 * server-client.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Minimal, server-only authenticated fetch wrapper for the Wix Data (CMS)
 * REST API. Credentials (WIX_API_KEY / WIX_SITE_ID) never leave this module —
 * callers get typed JSON back, never the headers or raw response.
 *
 * Never import this from a Client Component.
 */

const WIX_DATA_API = "https://www.wixapis.com/wix-data/v2";
const FETCH_TIMEOUT_MS = 15000;

export type WixServerClientErrorCode = "NOT_CONFIGURED" | "TIMEOUT" | "NETWORK_ERROR" | "RATE_LIMITED" | "UPSTREAM_ERROR";

export class WixServerClientError extends Error {
  readonly status: number;
  readonly code: WixServerClientErrorCode;
  constructor(message: string, status: number, code: WixServerClientErrorCode) {
    super(message);
    this.name = "WixServerClientError";
    this.status = status;
    this.code = code;
  }
}

export function isWixConfigured(): boolean {
  return Boolean(process.env.WIX_API_KEY && process.env.WIX_SITE_ID);
}

function getHeaders(): Record<string, string> {
  const apiKey = process.env.WIX_API_KEY;
  const siteId = process.env.WIX_SITE_ID;
  if (!apiKey || !siteId) {
    throw new WixServerClientError(
      "Wix credentials (WIX_API_KEY, WIX_SITE_ID) are not configured.",
      503,
      "NOT_CONFIGURED"
    );
  }
  return {
    "Content-Type": "application/json",
    Authorization: apiKey,
    "wix-site-id": siteId,
  };
}

export type WixHttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/** Shared request path: auth headers, timeout, typed errors. `label` names the API in error messages. */
async function wixRequest(url: string, label: string, path: string, method: WixHttpMethod, body?: unknown): Promise<unknown> {
  const headers = getHeaders();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const sendsBody = method !== "GET" && method !== "DELETE";
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      ...(sendsBody ? { body: JSON.stringify(body ?? {}) } : {}),
      signal: controller.signal,
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new WixServerClientError(`${label} request timed out: ${path}`, 504, "TIMEOUT");
    }
    throw new WixServerClientError(
      `${label} network error: ${err instanceof Error ? err.message : String(err)}`,
      502,
      "NETWORK_ERROR"
    );
  } finally {
    clearTimeout(timeoutId);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    // Wix's own per-minute quota (e.g. WDE0014) — distinct from a generic upstream failure
    // so callers writing many items in a batch can retry it instead of giving up outright.
    const code: WixServerClientErrorCode = res.status === 429 ? "RATE_LIMITED" : "UPSTREAM_ERROR";
    throw new WixServerClientError(`${label} error ${res.status} for ${path}: ${text}`, res.status, code);
  }
  return res.json();
}

/** Calls a `wix-data/v2` sub-path (e.g. "items/query", "items/{id}", "collections") with server-side auth. No body is sent for GET or DELETE. */
export async function wixDataFetch(subPath: string, body?: unknown, method: WixHttpMethod = "POST"): Promise<unknown> {
  return wixRequest(`${WIX_DATA_API}/${subPath}`, "Wix Data API", subPath, method, body);
}

/**
 * Calls any other Wix REST API under https://www.wixapis.com (e.g. "blog/v3/draft-posts",
 * "events/v3/events/{id}/publish") with the same server-side auth.
 */
export async function wixApiFetch(path: string, method: WixHttpMethod, body?: unknown): Promise<unknown> {
  return wixRequest(`https://www.wixapis.com/${path.replace(/^\//, "")}`, "Wix API", path, method, body);
}
