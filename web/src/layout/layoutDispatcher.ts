import type { ElkLayoutPayload, LayoutResult } from "./elkGraph";

export interface LayoutWorkerRequest {
  id: number;
  payload: ElkLayoutPayload;
}

export interface LayoutWorkerResponse {
  id: number;
  ok: boolean;
  result?: LayoutResult;
  error?: string;
}

export interface LayoutWorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror?: ((event: unknown) => void) | null;
}

export class LayoutCancelledError extends Error {
  constructor() {
    super("layout request cancelled");
    this.name = "LayoutCancelledError";
  }
}

export interface LayoutDispatcherOptions {
  createWorker?: () => LayoutWorkerLike;
  runDirect?: (payload: ElkLayoutPayload) => Promise<LayoutResult>;
  /** Allow forcing the direct path (used by tests / Node fallback). */
  preferWorker?: boolean;
}

interface PendingRequest {
  id: number;
  resolve: (result: LayoutResult) => void;
  reject: (error: Error) => void;
}

/**
 * Owns ELK layout execution. In the browser, requests run in a dedicated Web
 * Worker so ELK never blocks the main UI thread. Starting a new request
 * cancels any in-flight one: an actively busy worker is terminated (clean CPU
 * cancellation) and stale responses whose id no longer matches are ignored.
 */
export class LayoutDispatcher {
  private worker: LayoutWorkerLike | null = null;
  private workerBusy = false;
  private nextId = 1;
  private activeId: number | null = null;
  private pending: PendingRequest | null = null;
  private readonly options: LayoutDispatcherOptions;

  constructor(options: LayoutDispatcherOptions = {}) {
    this.options = options;
  }

  private canUseWorker(): boolean {
    return (this.options.preferWorker ?? true) && this.options.createWorker !== undefined;
  }

  private workerErrorMessage(error: string): Error {
    return new Error(`ELK Web Worker layout failed: ${error}`);
  }

  private handleMessage(data: unknown): void {
    if (typeof data !== "object" || data === null) return;
    const message = data as Partial<LayoutWorkerResponse>;
    if (typeof message.id !== "number") return;
    // Ignore stale/late responses from superseded requests.
    if (message.id !== this.activeId || !this.pending || this.pending.id !== message.id) {
      return;
    }
    const pending = this.pending;
    this.pending = null;
    this.activeId = null;
    this.workerBusy = false;
    if (message.ok && message.result) {
      pending.resolve(message.result);
    } else {
      pending.reject(this.workerErrorMessage(message.error ?? "unknown layout error"));
    }
  }

  private handleWorkerError(event: unknown): void {
    const pending = this.pending;
    this.pending = null;
    this.activeId = null;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.workerBusy = false;
    if (pending) {
      const detail =
        typeof event === "object" && event !== null && "message" in event
          ? String((event as { message: unknown }).message)
          : "worker error";
      pending.reject(this.workerErrorMessage(detail));
    }
  }

  private ensureWorker(): LayoutWorkerLike {
    if (this.worker && !this.workerBusy) return this.worker;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    const createWorker = this.options.createWorker!;
    const worker = createWorker();
    worker.onmessage = (event) => this.handleMessage(event.data);
    worker.onerror = (event) => this.handleWorkerError(event);
    this.worker = worker;
    this.workerBusy = false;
    return worker;
  }

  request(payload: ElkLayoutPayload): Promise<LayoutResult> {
    this.cancel();
    const id = this.nextId++;
    this.activeId = id;
    return new Promise<LayoutResult>((resolve, reject) => {
      this.pending = { id, resolve, reject };
      if (this.canUseWorker()) {
        const worker = this.ensureWorker();
        this.workerBusy = true;
        worker.postMessage({ id, payload } satisfies LayoutWorkerRequest);
        return;
      }
      const runDirect = this.options.runDirect;
      if (!runDirect) {
        const pending = this.pending;
        this.pending = null;
        this.activeId = null;
        pending?.reject(new Error("no ELK layout runner configured"));
        return;
      }
      void runDirect(payload)
        .then((result) => {
          if (this.pending?.id !== id) return;
          const pending = this.pending;
          this.pending = null;
          this.activeId = null;
          pending.resolve(result);
        })
        .catch((error: unknown) => {
          if (this.pending?.id !== id) return;
          const pending = this.pending;
          this.pending = null;
          this.activeId = null;
          pending.reject(error instanceof Error ? error : new Error(String(error)));
        });
    });
  }

  /** Cancel any in-flight layout; the old promise rejects with LayoutCancelledError. */
  cancel(): void {
    if (this.pending) {
      const pending = this.pending;
      this.pending = null;
      this.activeId = null;
      pending.reject(new LayoutCancelledError());
    }
    if (this.worker && this.workerBusy) {
      this.worker.terminate();
      this.worker = null;
    }
    this.workerBusy = false;
  }

  dispose(): void {
    this.cancel();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
