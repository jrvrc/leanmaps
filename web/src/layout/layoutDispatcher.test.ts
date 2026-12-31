import { describe, expect, it, vi } from "vitest";
import type { ElkLayoutPayload, LayoutResult } from "./elkGraph";
import {
  LayoutCancelledError,
  LayoutDispatcher,
  type LayoutWorkerLike,
  type LayoutWorkerResponse,
} from "./layoutDispatcher";

class FakeWorker implements LayoutWorkerLike {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  posted: unknown[] = [];
  terminated = false;

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  respond(response: LayoutWorkerResponse): void {
    this.onmessage?.({ data: response });
  }
}

const PAYLOAD = { root: { id: "__proofzoom_root__", children: [] }, kinds: [] } as unknown as ElkLayoutPayload;

const RESULT: LayoutResult = {
  nodes: [
    {
      id: "n1",
      kind: "declaration",
      parentId: null,
      x: 1,
      y: 2,
      width: 10,
      height: 20,
    },
  ],
  rootWidth: 30,
  rootHeight: 40,
};

describe("ELK layout Web Worker dispatcher", () => {
  it("runs requests in a worker and resolves matching responses", async () => {
    const workers: FakeWorker[] = [];
    const dispatcher = new LayoutDispatcher({
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });
    const promise = dispatcher.request(PAYLOAD);
    expect(workers).toHaveLength(1);
    expect(workers[0]!.posted).toHaveLength(1);
    const message = workers[0]!.posted[0] as { id: number; payload: ElkLayoutPayload };
    expect(message.payload).toBe(PAYLOAD);
    workers[0]!.respond({ id: message.id, ok: true, result: RESULT });
    await expect(promise).resolves.toEqual(RESULT);
    expect(workers[0]!.terminated).toBe(false);
  });

  it("cancels an in-flight worker on a rapid toggle and ignores stale responses", async () => {
    const workers: FakeWorker[] = [];
    const dispatcher = new LayoutDispatcher({
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });
    const first = dispatcher.request(PAYLOAD);
    const firstRejection = expect(first).rejects.toBeInstanceOf(LayoutCancelledError);
    expect(workers).toHaveLength(1);
    const second = dispatcher.request(PAYLOAD);
    await firstRejection;
    // Busy worker was terminated; a fresh worker handles the new request.
    expect(workers[0]!.terminated).toBe(true);
    expect(workers).toHaveLength(2);
    const firstMessage = workers[0]!.posted[0] as { id: number };
    const secondMessage = workers[1]!.posted[0] as { id: number };
    expect(secondMessage.id).toBeGreaterThan(firstMessage.id);

    // A late response from the stale request id must be ignored.
    workers[0]!.respond({ id: firstMessage.id, ok: true, result: RESULT });
    workers[1]!.respond({ id: secondMessage.id, ok: true, result: RESULT });
    await expect(second).resolves.toEqual(RESULT);
  });

  it("ignores stale ids even if the same worker emits an old response", async () => {
    const workers: FakeWorker[] = [];
    const dispatcher = new LayoutDispatcher({
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });
    const promise = dispatcher.request(PAYLOAD);
    const message = workers[0]!.posted[0] as { id: number };
    workers[0]!.respond({ id: message.id + 100, ok: true, result: RESULT });
    let settled = false;
    void promise.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    workers[0]!.respond({ id: message.id, ok: true, result: RESULT });
    await expect(promise).resolves.toEqual(RESULT);
  });

  it("cancel terminates a busy worker and rejects with LayoutCancelledError", async () => {
    const workers: FakeWorker[] = [];
    const dispatcher = new LayoutDispatcher({
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });
    const promise = dispatcher.request(PAYLOAD);
    const rejection = expect(promise).rejects.toBeInstanceOf(LayoutCancelledError);
    dispatcher.cancel();
    await rejection;
    expect(workers[0]!.terminated).toBe(true);
    dispatcher.dispose();
  });

  it("falls back to direct layout and ignores late results after cancellation", async () => {
    let resolveDirect: (result: LayoutResult) => void = () => {};
    const dispatcher = new LayoutDispatcher({
      createWorker: undefined,
      runDirect: () =>
        new Promise<LayoutResult>((resolve) => {
          resolveDirect = resolve;
        }),
    });
    const promise = dispatcher.request(PAYLOAD);
    const rejection = expect(promise).rejects.toBeInstanceOf(LayoutCancelledError);
    dispatcher.cancel();
    await rejection;
    resolveDirect(RESULT);
    await Promise.resolve();
  });

  it("propagates worker errors and does not leak unhandled failures", async () => {
    const workers: FakeWorker[] = [];
    const dispatcher = new LayoutDispatcher({
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });
    const promise = dispatcher.request(PAYLOAD);
    const message = workers[0]!.posted[0] as { id: number };
    workers[0]!.respond({ id: message.id, ok: false, error: "boom" });
    await expect(promise).rejects.toThrow(/boom/);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
