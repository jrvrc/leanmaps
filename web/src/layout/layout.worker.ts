import ELK from "elkjs/lib/elk.bundled.js";
import { decodeElkLayoutResult, type ElkLayoutPayload } from "./elkGraph";
import type { LayoutWorkerRequest, LayoutWorkerResponse } from "./layoutDispatcher";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<LayoutWorkerRequest>) => void) | null;
  postMessage: (message: LayoutWorkerResponse) => void;
};

const handleMessage = async (event: MessageEvent<LayoutWorkerRequest>) => {
  const { id, payload } = event.data;
  try {
    const elk = new ELK();
    // elk.bundled.js registers an internal GWT `self.onmessage` dispatcher the
    // first time ELK is constructed inside a worker scope, overwriting this
    // handler. Restore our handler so follow-up layout requests are not lost.
    scope.onmessage = handleMessage;
    const laidOut = await elk.layout(payload.root);
    const result = decodeElkLayoutResult(laidOut, payload.kinds);
    scope.postMessage({ id, ok: true, result });
  } catch (error) {
    scope.onmessage = handleMessage;
    const detail = error instanceof Error ? error.message : String(error);
    scope.postMessage({ id, ok: false, error: detail });
  }
};

scope.onmessage = handleMessage;

export type { ElkLayoutPayload };
