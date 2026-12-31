import type { Graph } from "../types";
import {
  BUNDLED_GRAPH_DATA_PATHS,
  BUNDLED_GRAPH_KEYS,
  BUNDLED_GRAPH_LABELS,
  type BundledGraphKey,
} from "./meta";

export { BUNDLED_GRAPH_KEYS, BUNDLED_GRAPH_LABELS };
export type { BundledGraphKey };

const cache = new Map<BundledGraphKey, Promise<Graph>>();

async function fetchBundledGraph(key: BundledGraphKey): Promise<Graph> {
  const url = new URL(BUNDLED_GRAPH_DATA_PATHS[key], document.baseURI).href;
  const response = await fetch(url);
  if (!response.ok) {
    const statusText = response.statusText ? ` ${response.statusText}` : "";
    throw new Error(`could not fetch ${url}: HTTP ${response.status}${statusText}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  // GitHub Pages / static hosts may serve the `.gz` file either with
  // Content-Encoding: gzip (already decoded by the browser) or as raw bytes.
  const magic = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  let text: string;
  if (magic) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("gzip decompression is not supported in this browser");
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    text = await new Response(stream).text();
  } else {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  }
  return JSON.parse(text) as Graph;
}

/** Lazily load one bundled demo graph once; concurrent callers share the request. */
export function loadBundledGraph(key: BundledGraphKey): Promise<Graph> {
  let pending = cache.get(key);
  if (!pending) {
    pending = fetchBundledGraph(key).catch((error: unknown) => {
      cache.delete(key);
      throw error;
    });
    cache.set(key, pending);
  }
  return pending;
}
