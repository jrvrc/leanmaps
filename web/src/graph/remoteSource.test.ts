import { describe, expect, it } from "vitest";
import {
  decodeGraphBytes,
  fetchRemoteGraphText,
  isGzipBytes,
  looksLikeGzipSource,
  sourceParamFromSearch,
  validateSourceUrl,
} from "./remoteSource";

const GZIP_OK_BASE64 = "H4sIAAAAAAAAA6tWys9WsiopKk2tBQCQX9SnCwAAAA==";

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

describe("?source= URL validation", () => {
  it("extracts the source parameter from a query string", () => {
    expect(sourceParamFromSearch("?source=https%3A%2F%2Fexample.com%2Fmap.json.gz&x=1")).toBe(
      "https://example.com/map.json.gz",
    );
    expect(sourceParamFromSearch("?x=1")).toBeNull();
    expect(sourceParamFromSearch("?source=")).toBe("");
  });

  it("accepts only absolute http/https URLs and detects .gz sources", () => {
    const okHttp = validateSourceUrl("http://example.com/map.json");
    expect(okHttp).toEqual({ ok: true, url: "http://example.com/map.json", isGzip: false });
    const okGzip = validateSourceUrl(" https://example.com/artifacts/map.json.gz?v=1 ");
    expect(okGzip).toEqual({
      ok: true,
      url: "https://example.com/artifacts/map.json.gz?v=1",
      isGzip: true,
    });

    for (const bad of [
      "",
      "   ",
      "not a url",
      "/relative/map.json",
      "javascript:alert(1)",
      "data:application/json,{}",
      "file:///tmp/map.json",
      "ftp://example.com/map.json",
      "blob:https://example.com/xyz",
    ]) {
      const result = validateSourceUrl(bad);
      expect(result.ok, bad).toBe(false);
      if (!result.ok) expect(result.error.length).toBeGreaterThan(0);
    }
  });

  it("reports CORS/network and HTTP errors clearly from fetch", async () => {
    await expect(
      fetchRemoteGraphText("file:///tmp/map.json", async () => new Response("{}")),
    ).rejects.toThrow(/only http: and https: are allowed/);

    await expect(
      fetchRemoteGraphText("https://example.com/map.json", async () => {
        throw new TypeError("Failed to fetch");
      }),
    ).rejects.toThrow(/CORS/);

    await expect(
      fetchRemoteGraphText(
        "https://example.com/map.json",
        async () => new Response("missing", { status: 404, statusText: "Not Found" }),
      ),
    ).rejects.toThrow(/HTTP 404 Not Found/);

    const text = await fetchRemoteGraphText(
      "https://example.com/map.json",
      async () => new Response('{"ok":true}', { status: 200 }),
    );
    expect(text).toBe('{"ok":true}');
  });

  it("detects and transparently decodes gzip graph bytes", async () => {
    const gz = base64ToBytes(GZIP_OK_BASE64);
    expect(isGzipBytes(gz)).toBe(true);
    expect(looksLikeGzipSource("https://example.com/map.json.gz?x=1")).toBe(true);
    expect(looksLikeGzipSource("/tmp/map.json")).toBe(false);
    expect(await decodeGraphBytes(gz, "https://example.com/map.json.gz")).toBe('{"ok":true}');
    // Servers that already applied Content-Encoding: gzip yield plain UTF-8 bytes.
    const plain = new TextEncoder().encode('{"ok":true}');
    expect(isGzipBytes(plain)).toBe(false);
    expect(await decodeGraphBytes(plain, "https://example.com/map.json.gz")).toBe('{"ok":true}');
    await expect(decodeGraphBytes(gz.slice(0, 4), "bad.gz")).rejects.toThrow(/decompress/);
  });
});
