export interface SourceUrlValid {
  ok: true;
  url: string;
  isGzip: boolean;
}

export interface SourceUrlInvalid {
  ok: false;
  error: string;
}

export type SourceUrlValidation = SourceUrlValid | SourceUrlInvalid;

/** Extract the first query parameter value (e.g. `source` or `bundle`). */
export function queryParamFromSearch(search: string, name: string): string | null {
  try {
    const params = new URLSearchParams(search);
    const values = params.getAll(name);
    if (values.length === 0) return null;
    return values[0] ?? "";
  } catch {
    return null;
  }
}

/** Extract the first `source` query parameter from a location search string. */
export function sourceParamFromSearch(search: string): string | null {
  return queryParamFromSearch(search, "source");
}

export function bundleParamFromSearch(search: string): string | null {
  return queryParamFromSearch(search, "bundle");
}

export interface BundleUrlValid {
  ok: true;
  /** Normalized manifest.json URL. */
  manifestUrl: string;
  /** Normalized directory URL containing the bundle. */
  directoryUrl: string;
}

export interface BundleUrlInvalid {
  ok: false;
  error: string;
}

export type BundleUrlValidation = BundleUrlValid | BundleUrlInvalid;

/**
 * Validate a `?bundle=` URL: only absolute http: / https: URLs are allowed.
 * A URL ending in `/` is treated as the bundle directory; a URL ending in
 * `.json` is treated as `manifest.json`; other URLs are treated as directories.
 */
export function validateBundleUrl(raw: string | null | undefined): BundleUrlValidation {
  const trimmed = (raw ?? "").trim();
  if (trimmed.length === 0) {
    return { ok: false, error: "missing ?bundle= URL" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: `invalid ?bundle= URL "${trimmed}" (must be an absolute http:// or https:// URL)`,
    };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      error: `unsupported ?bundle= URL scheme "${parsed.protocol}" (only http: and https: are allowed)`,
    };
  }
  const lowerPath = parsed.pathname.toLowerCase();
  let manifestUrl: string;
  let directoryUrl: string;
  if (lowerPath.endsWith(".json")) {
    parsed.hash = "";
    manifestUrl = parsed.href;
    directoryUrl = new URL("./", parsed).href;
  } else {
    const dir = new URL(parsed.href);
    dir.hash = "";
    if (!dir.pathname.endsWith("/")) dir.pathname = `${dir.pathname}/`;
    directoryUrl = dir.href;
    manifestUrl = new URL("manifest.json", dir).href;
  }
  return { ok: true, manifestUrl, directoryUrl };
}

/**
 * Validate a `?source=` URL: only absolute http: / https: URLs are allowed.
 * Relative URLs, data:, blob:, file:, javascript:, and other schemes are rejected.
 */
export function validateSourceUrl(raw: string | null | undefined): SourceUrlValidation {
  const trimmed = (raw ?? "").trim();
  if (trimmed.length === 0) {
    return { ok: false, error: "missing ?source= URL" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: `invalid ?source= URL "${trimmed}" (must be an absolute http:// or https:// URL)` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      error: `unsupported ?source= URL scheme "${parsed.protocol}" (only http: and https: are allowed)`,
    };
  }
  return {
    ok: true,
    url: parsed.href,
    isGzip: parsed.pathname.toLowerCase().endsWith(".gz"),
  };
}

export function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export function looksLikeGzipSource(nameOrUrl: string): boolean {
  const withoutQuery = nameOrUrl.split(/[?#]/, 1)[0] ?? nameOrUrl;
  return withoutQuery.toLowerCase().endsWith(".gz");
}

export async function decompressGzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("gzip decompression is not supported in this browser (DecompressionStream unavailable)");
  }
  const arrayBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(arrayBuffer).set(bytes);
  const stream = new Blob([arrayBuffer]).stream().pipeThrough(new DecompressionStream("gzip"));
  const output = await new Response(stream).arrayBuffer();
  return new Uint8Array(output);
}

/**
 * Decode raw graph bytes to UTF-8 text, transparently decompressing gzip when
 * the gzip magic bytes are present (or when a .gz source still carries a raw
 * gzip stream). If a server already decoded Content-Encoding: gzip, the bytes
 * have no gzip magic and are decoded directly as UTF-8.
 */
export async function decodeGraphBytes(
  bytes: Uint8Array,
  nameOrUrl = "",
): Promise<string> {
  const gzipMagic = isGzipBytes(bytes);
  let payload = bytes;
  if (gzipMagic) {
    try {
      payload = await decompressGzipBytes(bytes);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`could not decompress gzip data: ${detail}`);
    }
  } else if (looksLikeGzipSource(nameOrUrl)) {
    // Either the transport already decompressed Content-Encoding: gzip, or the
    // file is mislabeled. Try decoding as UTF-8 JSON; parse validation will
    // report a clear error if it is not valid JSON.
    payload = bytes;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(payload);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`could not decode graph as UTF-8 text: ${detail}`);
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Fetch and decode a remote graph source with clear CORS / HTTP / gzip error
 * messages. Never throws a non-Error payload.
 */
export async function fetchRemoteGraphText(
  rawUrl: string,
  fetchImpl: FetchLike | undefined = typeof fetch === "function" ? fetch.bind(globalThis) : undefined,
): Promise<string> {
  const validation = validateSourceUrl(rawUrl);
  if (!validation.ok) throw new Error(validation.error);
  if (!fetchImpl) throw new Error("fetch is not available in this browser");
  let response: Response;
  try {
    response = await fetchImpl(validation.url, {
      redirect: "follow",
      headers: { Accept: "application/json, application/gzip, application/octet-stream, */*" },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `could not fetch ${validation.url}: ${detail}. Check the URL, network access, and whether the host allows cross-origin (CORS) requests.`,
    );
  }
  if (!response.ok) {
    const statusText = response.statusText ? ` ${response.statusText}` : "";
    throw new Error(`could not fetch ${validation.url}: HTTP ${response.status}${statusText}`);
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`could not read response body from ${validation.url}: ${detail}`);
  }
  return decodeGraphBytes(bytes, validation.url);
}
