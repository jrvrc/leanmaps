import ELK from "elkjs/lib/elk.bundled.js";
import { decodeElkLayoutResult, type ElkLayoutPayload } from "./elkGraph";
import type { LayoutWorkerRequest, LayoutWorkerResponse } from "./layoutDispatcher";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<LayoutWorkerRequest>) => void) | null;
  postMessage: (message: LayoutWorkerResponse) => void;
};

scope.onmessage = async (event) => {
  const { id, payload } = event.data;
  try {
    const elk = new ELK();
    const laidOut = await elk.layout(payload.root);
    const result = decodeElkLayoutResult(laidOut, payload.kinds);
    scope.postMessage({ id, ok: true, result });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    scope.postMessage({ id, ok: false, error: detail });
  }
};

export type { ElkLayoutPayload };
