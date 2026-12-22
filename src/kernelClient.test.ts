import { describe, it, expect, vi, beforeEach } from "vitest";
import { EventEmitter } from "events";

// A fake ChildProcess: records every `.send()` call so a test can reply by
// emitting a "message" event, and tracks `.kill()` calls without spawning a
// real process — the request/response correlation + queueing logic in
// kernelClient.ts is pure control flow over these events, so it's fully
// testable without a real dist/kernel-worker.js or WASM (that's what the
// Phase 0 spike script + npm run mcp:smoke cover instead).
interface SentRequest {
  id: number;
  fn: string;
  args: unknown[];
}

class FakeChild extends EventEmitter {
  sent: SentRequest[] = [];
  killed: string[] = [];
  stderr = new EventEmitter();
  send(msg: unknown, cb?: (err?: Error) => void): boolean {
    this.sent.push(msg as SentRequest);
    cb?.();
    return true;
  }
  kill(signal?: string): boolean {
    this.killed.push(signal ?? "SIGTERM");
    // Real child_process semantics: killing fires 'exit', not a direct callback.
    queueMicrotask(() => this.emit("exit", null, signal ?? "SIGTERM"));
    return true;
  }
}

let fakeChildren: FakeChild[] = [];

vi.mock("child_process", () => ({
  fork: vi.fn(() => {
    const c = new FakeChild();
    fakeChildren.push(c);
    return c;
  }),
}));

// Imported AFTER the mock is registered (vi.mock is hoisted by vitest, so
// this static import already sees the mocked module).
const { createKernelClient, JobCancelledError, parseVmRssKb, memoryLimitExceeded } = await import("./kernelClient");

function reply(child: FakeChild, id: number, result: unknown): void {
  child.emit("message", { id, ok: true, result });
}
function replyError(child: FakeChild, id: number, message: string): void {
  child.emit("message", { id, ok: false, error: { message } });
}
function lastRequest(child: FakeChild): SentRequest {
  return child.sent[child.sent.length - 1];
}

beforeEach(() => {
  fakeChildren = [];
});

describe("createKernelClient", () => {
  it("lazily spawns a child only on the first call, not at creation", () => {
    createKernelClient("/ext");
    expect(fakeChildren).toHaveLength(0);
  });

  it("sends a request and resolves with the unmarshaled result", async () => {
    const client = createKernelClient("/ext");
    const promise = client.isRenderAvailable();
    await Promise.resolve(); // let the queued `run()` execute
    const child = fakeChildren[0];
    const req = lastRequest(child);
    expect(req.fn).toBe("isRenderAvailable");
    reply(child, req.id, { available: true });
    await expect(promise).resolves.toEqual({ available: true });
  });

  it("rejects the caller when the child replies with ok:false", async () => {
    const client = createKernelClient("/ext");
    const promise = client.isRenderAvailable();
    await Promise.resolve();
    const child = fakeChildren[0];
    const req = lastRequest(child);
    replyError(child, req.id, "boom");
    await expect(promise).rejects.toThrow("boom");
  });

  it("serializes two calls — the second is not sent until the first settles", async () => {
    const client = createKernelClient("/ext");
    const p1 = client.isRenderAvailable();
    const p2 = client.isRenderAvailable();
    await Promise.resolve();
    await Promise.resolve();
    const child = fakeChildren[0];
    expect(child.sent).toHaveLength(1); // only the first request has been sent so far
    reply(child, child.sent[0].id, { available: true });
    await p1;
    await Promise.resolve();
    await Promise.resolve();
    expect(child.sent).toHaveLength(2); // now the second was sent
    reply(child, child.sent[1].id, { available: false });
    await expect(p2).resolves.toEqual({ available: false });
  });

  it("reuses the same child across multiple calls (no respawn on every call)", async () => {
    const client = createKernelClient("/ext");
    const p1 = client.isRenderAvailable();
    await Promise.resolve();
    reply(fakeChildren[0], fakeChildren[0].sent[0].id, { available: true });
    await p1;
    const p2 = client.isRenderAvailable();
    await Promise.resolve();
    await Promise.resolve();
    expect(fakeChildren).toHaveLength(1);
    reply(fakeChildren[0], fakeChildren[0].sent[1].id, { available: true });
    await p2;
  });

  it("a rejected call does not wedge the queue for the next call", async () => {
    const client = createKernelClient("/ext");
    const p1 = client.isRenderAvailable();
    await Promise.resolve();
    const child = fakeChildren[0];
    replyError(child, child.sent[0].id, "first failed");
    await expect(p1).rejects.toThrow("first failed");
    const p2 = client.isRenderAvailable();
    await Promise.resolve();
    await Promise.resolve();
    expect(child.sent).toHaveLength(2);
    reply(child, child.sent[1].id, { available: true });
    await expect(p2).resolves.toEqual({ available: true });
  });

  it("cancelCurrent kills the child and rejects any pending request", async () => {
    const client = createKernelClient("/ext");
    const promise = client.isRenderAvailable();
    await Promise.resolve();
    const child = fakeChildren[0];
    client.cancelCurrent();
    await expect(promise).rejects.toThrow();
    expect(child.killed).toEqual(["SIGKILL"]);
  });

  it("a fresh child is spawned for the call after cancelCurrent", async () => {
    const client = createKernelClient("/ext");
    const p1 = client.isRenderAvailable();
    await Promise.resolve();
    client.cancelCurrent();
    await expect(p1).rejects.toThrow();
    await Promise.resolve(); // let the exit-triggered cleanup run
    const p2 = client.isRenderAvailable();
    await Promise.resolve();
    await Promise.resolve();
    expect(fakeChildren).toHaveLength(2);
    reply(fakeChildren[1], fakeChildren[1].sent[0].id, { available: true });
    await expect(p2).resolves.toEqual({ available: true });
  });

  it("cancels a queued owner's kernel work without interrupting the active owner's call", async () => {
    const client = createKernelClient("/ext");
    const active = client.withJob({ owner: "tab-a" }).isRenderAvailable();
    const queued = client.withJob({ owner: "tab-b" }).isRenderAvailable();
    await Promise.resolve(); await Promise.resolve();
    const child = fakeChildren[0];
    expect(child.sent).toHaveLength(1);
    expect(client.jobs().find((job) => job.owner === "tab-b")?.state).toBe("queued");
    expect(client.cancel({ owner: "tab-b" })).toBe(1);
    expect(child.killed).toEqual([]);
    reply(child, child.sent[0].id, { available: true });
    await expect(active).resolves.toEqual({ available: true });
    await expect(queued).rejects.toThrow(/cancelled/);
    expect(child.sent).toHaveLength(1);
  });

  it("kills only the active owner's kernel request", async () => {
    const client = createKernelClient("/ext");
    const active = client.withJob({ owner: "tab-a" }).isRenderAvailable();
    const queued = client.withJob({ owner: "tab-b" }).isRenderAvailable();
    await Promise.resolve(); await Promise.resolve();
    const firstChild = fakeChildren[0];
    expect(client.cancel({ owner: "wrong-owner" })).toBe(0);
    expect(client.cancel({ owner: "tab-a" })).toBe(1);
    await expect(active).rejects.toThrow();
    await Promise.resolve(); await Promise.resolve();
    expect(firstChild.killed).toEqual(["SIGKILL"]);
    const secondChild = fakeChildren[1];
    expect(secondChild.sent).toHaveLength(1);
    reply(secondChild, secondChild.sent[0].id, { available: false });
    await expect(queued).resolves.toEqual({ available: false });
  });

  it("an unexpected child exit rejects any still-pending request", async () => {
    const client = createKernelClient("/ext");
    const promise = client.isRenderAvailable();
    await Promise.resolve();
    const child = fakeChildren[0];
    child.emit("exit", 1, null);
    await expect(promise).rejects.toThrow(/exited unexpectedly/);
  });

  it("two independently created clients each get their own child", async () => {
    const clientA = createKernelClient("/ext-a");
    const clientB = createKernelClient("/ext-b");
    const pA = clientA.isRenderAvailable();
    const pB = clientB.isRenderAvailable();
    await Promise.resolve();
    await Promise.resolve();
    expect(fakeChildren).toHaveLength(2);
    reply(fakeChildren[0], fakeChildren[0].sent[0].id, { available: true });
    reply(fakeChildren[1], fakeChildren[1].sent[0].id, { available: false });
    await expect(pA).resolves.toEqual({ available: true });
    await expect(pB).resolves.toEqual({ available: false });
  });

  describe("the 3 document-cache-aware DocumentPipeline methods (Phase 2)", () => {
    it("loadBRepCachedForDocument sends the documentKey as the first arg and resolves with the result", async () => {
      const client = createKernelClient("/ext");
      const promise = client.loadBRepCachedForDocument("file:///a.stp", "/ext", new Uint8Array([1, 2, 3]), "step", []);
      await Promise.resolve();
      const child = fakeChildren[0];
      const req = lastRequest(child);
      expect(req.fn).toBe("loadBRepCachedForDocument");
      expect(req.args[0]).toBe("file:///a.stp"); // the documentKey, plain string, no marshaling needed
      reply(child, req.id, { groups: [], edges: [], points: [], tree: { id: "root", label: "root" } });
      await expect(promise).resolves.toEqual({ groups: [], edges: [], points: [], tree: { id: "root", label: "root" } });
    });

    it("disposeBRepCacheForDocument sends the documentKey and resolves", async () => {
      const client = createKernelClient("/ext");
      const promise = client.disposeBRepCacheForDocument("file:///a.stp");
      await Promise.resolve();
      const child = fakeChildren[0];
      const req = lastRequest(child);
      expect(req.fn).toBe("disposeBRepCacheForDocument");
      expect(req.args[0]).toBe("file:///a.stp");
      reply(child, req.id, undefined);
      await expect(promise).resolves.toBeUndefined();
    });

    it("resolveAssemblyTreeForDocument sends the documentKey + extension path and resolves with the tree or null", async () => {
      const client = createKernelClient("/ext");
      const tree = { id: "root", label: "STEP", children: [{ id: "xcaf-asm-1", label: "Assembly 1", children: [{ id: "solid-0", label: "Solid 1" }] }] };
      const promise = client.resolveAssemblyTreeForDocument("file:///a.stp", "/ext");
      await Promise.resolve();
      const child = fakeChildren[0];
      const req = lastRequest(child);
      expect(req.fn).toBe("resolveAssemblyTreeForDocument");
      expect(req.args).toEqual(["file:///a.stp", "/ext"]);
      reply(child, req.id, tree);
      await expect(promise).resolves.toEqual(tree);

      const none = client.resolveAssemblyTreeForDocument("file:///gone.stp", "/ext");
      await Promise.resolve();
      reply(child, lastRequest(child).id, null);
      await expect(none).resolves.toBeNull();
    });

    it("readMeshioFieldValues round-trips like any other Pipeline call", async () => {
      const client = createKernelClient("/ext");
      const promise = client.readMeshioFieldValues(new Uint8Array([9]), "vtk", "Temperature", "point");
      await Promise.resolve();
      const child = fakeChildren[0];
      const req = lastRequest(child);
      expect(req.fn).toBe("readMeshioFieldValues");
      reply(child, req.id, null);
      await expect(promise).resolves.toBeNull();
    });
  });

  // Real (tiny) timeouts rather than vi.useFakeTimers() — simpler and avoids
  // fake-timer/microtask-ordering interactions with the queue's own
  // Promise-chain sequencing; a few tens of real milliseconds per test is
  // negligible for this suite's overall runtime.
  describe("the per-call watchdog timeout (Phase 3)", () => {
    it("rejects and kills the child when it never responds within timeoutMs", async () => {
      const client = createKernelClient("/ext", { timeoutMs: 20 });
      const promise = client.isRenderAvailable();
      await expect(promise).rejects.toThrow(/did not respond within 20ms/);
      const child = fakeChildren[0];
      expect(child.sent).toHaveLength(1);
      expect(child.killed).toEqual(["SIGKILL"]);
    });

    it("a late response after the timeout already fired is ignored, not a double-settle", async () => {
      const client = createKernelClient("/ext", { timeoutMs: 20 });
      const promise = client.isRenderAvailable();
      await expect(promise).rejects.toThrow(/did not respond/);
      const child = fakeChildren[0];
      const req = lastRequest(child);
      // The (now-irrelevant) real child eventually "replies" after all — must not throw.
      expect(() => reply(child, req.id, { available: true })).not.toThrow();
    });

    it("does not fire the watchdog for a call that responds well within timeoutMs", async () => {
      const client = createKernelClient("/ext", { timeoutMs: 5000 });
      const promise = client.isRenderAvailable();
      await Promise.resolve();
      const child = fakeChildren[0];
      reply(child, lastRequest(child).id, { available: true });
      await expect(promise).resolves.toEqual({ available: true });
      expect(child.killed).toEqual([]);
    });

    it("defaults to a generous timeout when none is configured", async () => {
      const client = createKernelClient("/ext");
      const promise = client.isRenderAvailable();
      await Promise.resolve();
      const child = fakeChildren[0];
      reply(child, lastRequest(child).id, { available: true });
      await expect(promise).resolves.toEqual({ available: true });
      expect(child.killed).toEqual([]);
    });
  });
  describe("kernel readiness (status bar)", () => {
    const call = (client: ReturnType<typeof createKernelClient>, fn: "loadBRep" | "generateMesh") =>
      (client[fn] as (...a: unknown[]) => Promise<unknown>)("/ext");

    it("starts idle and reports loading → ready around a call that needs OCCT", async () => {
      const client = createKernelClient("/ext");
      const seen: string[] = [];
      client.onKernelState((s) => seen.push(s.occt));
      expect(client.kernelState().occt).toBe("idle");
      const p = call(client, "loadBRep");
      await Promise.resolve();
      expect(client.kernelState().occt).toBe("loading");
      const child = fakeChildren[0];
      reply(child, lastRequest(child).id, {});
      await p;
      expect(client.kernelState().occt).toBe("ready");
      expect(client.kernelState().gmsh).toBe("idle");
      expect(seen).toEqual(["loading", "ready"]);
    });

    it("a rejected first call leaves the kernel idle, not stuck loading", async () => {
      const client = createKernelClient("/ext");
      const p = call(client, "generateMesh");
      await Promise.resolve();
      const child = fakeChildren[0];
      replyError(child, lastRequest(child).id, "boom");
      await expect(p).rejects.toThrow("boom");
      expect(client.kernelState().gmsh).toBe("idle");
    });

    it("killing the child (cancel / watchdog / crash) resets every kernel to idle", async () => {
      const client = createKernelClient("/ext");
      const p = call(client, "loadBRep");
      await Promise.resolve();
      const child = fakeChildren[0];
      reply(child, lastRequest(child).id, {});
      await p;
      expect(client.kernelState().occt).toBe("ready");
      client.cancelCurrent();
      await Promise.resolve();
      await Promise.resolve();
      expect(client.kernelState().occt).toBe("idle");
    });

    it("does not notify for a call that touches no kernel, and unsubscribes cleanly", async () => {
      const client = createKernelClient("/ext");
      let n = 0;
      const off = client.onKernelState(() => n++);
      const p = client.isRenderAvailable();
      await Promise.resolve();
      reply(fakeChildren[0], lastRequest(fakeChildren[0]).id, { available: true });
      await p;
      expect(n).toBe(0);
      off();
      const q = call(client, "loadBRep");
      await Promise.resolve();
      reply(fakeChildren[0], lastRequest(fakeChildren[0]).id, {});
      await q;
      expect(n).toBe(0);
    });
  });
  describe("document-scoped jobs (owner / signal / per-call timeout)", () => {
    it("cancelling owner B never interrupts owner A's running job", async () => {
      const client = createKernelClient("/ext");
      const a = client.withJob({ owner: "A" });
      const b = client.withJob({ owner: "B" });
      const pa = a.isRenderAvailable();
      const pb = b.isRenderAvailable();
      const child = fakeChildren[0];
      expect(child.sent).toHaveLength(1); // A running, B queued
      expect(b.cancel).toBeTypeOf("function");
      b.cancel();
      await expect(pb).rejects.toBeInstanceOf(JobCancelledError);
      expect(child.killed).toEqual([]); // A's child survives
      reply(child, child.sent[0].id, { available: true });
      await expect(pa).resolves.toEqual({ available: true });
      expect(child.sent).toHaveLength(1); // B was never sent
    });

    it("cancelling the running owner kills only its job; queued work of another owner dispatches to a fresh child", async () => {
      const client = createKernelClient("/ext");
      const pa = client.withJob({ owner: "A" }).isRenderAvailable();
      const pb = client.withJob({ owner: "B" }).isRenderAvailable();
      expect(client.cancel({ owner: "A" })).toBe(1);
      await expect(pa).rejects.toBeInstanceOf(JobCancelledError);
      expect(fakeChildren[0].killed).toEqual(["SIGKILL"]);
      expect(fakeChildren).toHaveLength(2); // B went straight to a respawned child
      expect(fakeChildren[0].sent).toHaveLength(1);
      const c2 = fakeChildren[1];
      expect(lastRequest(c2).fn).toBe("isRenderAvailable");
      await Promise.resolve();
      await Promise.resolve(); // the old child's exit arrives late — must not touch B
      reply(c2, lastRequest(c2).id, { available: false });
      await expect(pb).resolves.toEqual({ available: false });
    });

    it("a worker exit settles the running job exactly once and leaves the queue intact", async () => {
      const client = createKernelClient("/ext");
      let settledA = 0;
      const pa = client.isRenderAvailable().then(
        () => settledA++,
        () => settledA++
      );
      const pb = client.isRenderAvailable();
      fakeChildren[0].emit("exit", 1, null);
      fakeChildren[0].emit("exit", 1, null); // duplicate exit/error events
      fakeChildren[0].emit("error", new Error("again"));
      await pa;
      expect(settledA).toBe(1);
      const c2 = fakeChildren[1];
      reply(c2, lastRequest(c2).id, { available: true });
      await expect(pb).resolves.toEqual({ available: true });
    });

    it("an already-aborted signal rejects without sending; aborting later cancels", async () => {
      const client = createKernelClient("/ext");
      const ac = new AbortController();
      ac.abort();
      await expect(client.withJob({ signal: ac.signal }).isRenderAvailable()).rejects.toBeInstanceOf(JobCancelledError);
      expect(fakeChildren).toHaveLength(0);
      const ac2 = new AbortController();
      const p = client.withJob({ signal: ac2.signal }).isRenderAvailable();
      ac2.abort();
      await expect(p).rejects.toBeInstanceOf(JobCancelledError);
      expect(fakeChildren[0].killed).toEqual(["SIGKILL"]);
    });

    it("dispose kills the child, rejects running, queued and later calls, and never spawns again", async () => {
      const client = createKernelClient("/ext");
      const calls = [client.isRenderAvailable(), client.isRenderAvailable()];
      const settled = Promise.allSettled(calls);
      await Promise.resolve();
      client.dispose();
      expect((await settled).map((r) => r.status)).toEqual(["rejected", "rejected"]);
      expect(fakeChildren[0].killed.length).toBe(1);
      await expect(client.isRenderAvailable()).rejects.toBeInstanceOf(JobCancelledError);
      expect(fakeChildren).toHaveLength(1);
    });

    it("dispose kills an idle child", async () => {
      const client = createKernelClient("/ext");
      const call = client.isRenderAvailable();
      await Promise.resolve();
      reply(fakeChildren[0], lastRequest(fakeChildren[0]).id, true);
      await call;
      client.dispose();
      expect(fakeChildren[0].killed.length).toBe(1);
    });

    it("a per-call timeout overrides the client default, and the next call succeeds", async () => {
      const client = createKernelClient("/ext", { timeoutMs: 60_000 });
      await expect(client.withJob({ timeoutMs: 15 }).isRenderAvailable()).rejects.toThrow(/within 15ms/);
      const p = client.isRenderAvailable();
      const c2 = fakeChildren[1];
      reply(c2, lastRequest(c2).id, { available: true });
      await expect(p).resolves.toEqual({ available: true });
    });

    it("jobs() / onJobs report queued and running work", async () => {
      const client = createKernelClient("/ext");
      const seen: number[] = [];
      client.onJobs((j) => seen.push(j.length));
      const pa = client.withJob({ owner: "A" }).isRenderAvailable();
      const pb = client.withJob({ owner: "B" }).loadBRep("/ext" as never, new Uint8Array() as never, "step" as never);
      expect(client.jobs().map((j) => [j.owner, j.state, j.fn])).toEqual([
        ["A", "running", "isRenderAvailable"],
        ["B", "queued", "loadBRep"],
      ]);
      reply(fakeChildren[0], fakeChildren[0].sent[0].id, {});
      await pa;
      reply(fakeChildren[0], fakeChildren[0].sent[1].id, {});
      await pb;
      expect(client.jobs()).toEqual([]);
      expect(seen[seen.length - 1]).toBe(0);
    });
  });

  describe("memory ceiling helpers (roadmap: kernel memory ceiling)", () => {
    it("parses VmRSS from /proc status text", () => {
      expect(parseVmRssKb("Name:\tnode\nVmRSS:\t  131072 kB\nVmSize:\t 999 kB\n")).toBe(131072);
      expect(parseVmRssKb("Name:\tnode\n")).toBeNull();
    });

    it("exceeds only above a positive limit", () => {
      expect(memoryLimitExceeded(600, 500)).toBe(true);
      expect(memoryLimitExceeded(500, 500)).toBe(false);
      expect(memoryLimitExceeded(10_000, 0)).toBe(false);
    });
  });

});
