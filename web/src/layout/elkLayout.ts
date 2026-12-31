import type { ProjectedGraph } from "../graph/projection";
import {
  buildElkLayoutPayload,
  decodeElkLayoutResult,
  type ElkLayoutPayload,
  type LayoutResult,
} from "./elkGraph";
import { LayoutDispatcher, type LayoutWorkerLike } from "./layoutDispatcher";

export {
  CLUSTER_HEADER_HEIGHT,
  CLUSTER_SUMMARY_SIZE,
  DECLARATION_NODE_SIZE,
  FILE_NODE_SIZE,
  STEP_NODE_SIZE,
  TARGET_NODE_SIZE,
  layoutBounds,
} from "./elkGraph";
export type {
  ElkLayoutPayload,
  LayoutNode,
  LayoutNodeKind,
  LayoutResult,
} from "./elkGraph";
export {
  LayoutCancelledError,
  LayoutDispatcher,
  type LayoutWorkerLike,
  type LayoutWorkerRequest,
  type LayoutWorkerResponse,
} from "./layoutDispatcher";

export const LARGE_LAYOUT_NODE_THRESHOLD = 350;

/** Direct in-process ELK layout (Node/Vitest fallback and pure-function boundary). */
export async function runDirectElkLayout(payload: ElkLayoutPayload): Promise<LayoutResult> {
  // Keep the large ELK engine out of the initial browser bundle; this path is
  // only used by Node/Vitest or as an explicit direct fallback.
  const { default: ELK } = await import("elkjs/lib/elk.bundled.js");
  const elk = new ELK();
  const laidOut = await elk.layout(payload.root);
  return decodeElkLayoutResult(laidOut, payload.kinds);
}

const defaultDispatcher = new LayoutDispatcher({
  createWorker:
    typeof Worker !== "undefined"
      ? () =>
          new Worker(new URL("./layout.worker.ts", import.meta.url), {
            type: "module",
            name: "proofzoom-elk-layout",
          }) as unknown as LayoutWorkerLike
      : undefined,
  runDirect: runDirectElkLayout,
});

export interface LayoutRequestOptions {
  dispatcher?: LayoutDispatcher;
}

/** Lay out a projected graph, using the ELK Web Worker in browsers and a direct fallback in Node. */
export function layoutProjectedGraph(
  projected: ProjectedGraph,
  options: LayoutRequestOptions = {},
): Promise<LayoutResult> {
  const payload = buildElkLayoutPayload(projected);
  const dispatcher = options.dispatcher ?? defaultDispatcher;
  return dispatcher.request(payload);
}

/** Cancel the current default layout request (e.g. when switching layers/toggles). */
export function cancelPendingLayout(): void {
  defaultDispatcher.cancel();
}

export function disposeDefaultLayoutDispatcher(): void {
  defaultDispatcher.dispose();
}
