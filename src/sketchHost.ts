/**
 * Live sketches for one open document: brings its sketches up to date before
 * the model is shown, and works out the sketches for other values of its
 * variables. Takes its state, kernel and messages from the host, so it runs in
 * a unit test.
 */
import type { EditOp } from "./editOps";
import type { LocatedReference } from "./edgeReferenceHost";
import { resolveEditOps } from "./editVariables";
import { describeLost, followSketches, mayNeedFollowing, rememberLocated, type SketchFollowDeps, type SketchFollowResult, type SketchState } from "./sketchFollow";

export interface LiveSketchDeps {
  state(): SketchState;
  /** What the kernel replays of an op list: suppression applied, without what the file holds already. */
  replayed(ops: EditOp[]): EditOp[];
  solve: SketchFollowDeps["solve"];
  /** Undefined for a model without exact edges. */
  locate?(replayed: EditOp[]): Promise<LocatedReference[]>;
  /** Tells one state of the source file from another. */
  stamp(): Promise<string>;
  /** Takes the solved sketches into the document and saves them. */
  store(ops: EditOp[], constraints: SketchState["constraints"]): void;
  /** Has the ids of Parts, annotations and layers follow from one op list to another. */
  rebind(from: EditOp[], to: EditOp[]): Promise<void>;
  /** What could not follow, each time the list changes. Empty when all is well. */
  report(lines: string[]): void;
}

export class LiveSketches {
  private turn = 0;
  private running: Promise<void> | undefined;
  private reported = "";
  /** The op list that the stored ids still belong to, while it is not the one shown. */
  private idsOf: EditOp[] | undefined;
  private rebinding: Promise<void> = Promise.resolve();
  /** How many changes of the window have arrived: `followed` of an `edits` post. */
  changes = 0;
  private readonly located: (replayed: EditOp[]) => Promise<LocatedReference[]>;
  /** What could not follow at the last settling. */
  notes: string[] = [];

  constructor(private readonly deps: LiveSketchDeps) {
    this.located = rememberLocated(async (ops) => {
      if (!deps.locate) throw new Error("only a model with exact surfaces has edges that a sketch can follow");
      return deps.locate(ops);
    }, () => deps.stamp());
  }

  /** Whether {@link settle} has anything to look at. */
  pending(): boolean { return mayNeedFollowing(this.deps.state()); }

  /** Resolves when no settling is under way. Undefined when none is. */
  idle(): Promise<void> | undefined { return this.running; }

  /**
   * Brings the sketches up to date, then has the model shown. With
   * `previousOps` the stored ids follow from that list to the one shown. A call
   * that a later one overtakes leaves both to it.
   */
  async load(start: () => void, previousOps?: EditOp[]): Promise<void> {
    this.idsOf ??= previousOps;
    // A mesh is changed in the window, which needs no load for it.
    if (this.deps.locate && this.pending() && !(await this.settle())) return;
    start();
    const from = this.idsOf, to = this.deps.state().ops;
    this.idsOf = undefined;
    if (from) this.rebinding = this.rebinding.then(() => this.deps.rebind(from, to));
  }

  /** The document is closed: what is under way is dropped. */
  stop(): void { this.turn++; }

  /** Solves what needs it. False when a later call has taken over, which then goes on with the newest state. */
  settle(): Promise<boolean> {
    const mine = ++this.turn, run = this.run(mine);
    const done: Promise<void> = run.then(() => undefined, () => undefined).then(() => void (this.running === done && (this.running = undefined)));
    this.running = done;
    return run;
  }

  private async run(mine: number): Promise<boolean> {
    for (;;) {
      const before = this.deps.state();
      let r: SketchFollowResult | undefined, notes: string[];
      try {
        r = mayNeedFollowing(before) ? await this.follow(before) : undefined;
        notes = r ? [...r.issues, ...describeLost(r.lost)] : [];
      } catch (err) {
        notes = [`The sketches could not be solved again: ${err instanceof Error ? err.message : String(err)}`];
      }
      if (mine !== this.turn) return false;
      const now = this.deps.state();
      // Changed without a new call: start again with what is there now.
      if (now.ops !== before.ops || JSON.stringify([now.constraints, now.values, now.bakedThrough]) !== JSON.stringify([before.constraints, before.values, before.bakedThrough])) continue;
      this.notes = notes;
      if (r?.changed) this.deps.store(r.ops, r.constraints);
      const text = notes.join("\n");
      if (text !== this.reported) this.deps.report(notes);
      this.reported = text;
      return true;
    }
  }

  private follow(state: SketchState, located = this.located): Promise<SketchFollowResult> {
    return followSketches(state, {
      solve: this.deps.solve,
      locate: async (ops) => (await located(this.deps.replayed(ops))).map((f) => ({ ...f, index: f.index + state.bakedThrough })),
    });
  }

  /** What the kernel replays for other values of the variables. Throws where a sketch cannot follow them. */
  async replayedFor(values: Record<string, number>): Promise<{ ops: EditOp[]; issues: string[] }> {
    const now = this.deps.state(), resolved = resolveEditOps(now.ops, values), state = { ...now, ops: resolved.ops, values };
    if (!mayNeedFollowing(state)) return { ops: this.deps.replayed(resolved.ops), issues: resolved.issues };
    // Its own memory, so that a sweep does not push out what is known of the model on screen.
    const r = await this.follow(state, rememberLocated(async (ops) => this.deps.locate?.(ops) ?? [], () => this.deps.stamp()));
    if (r.issues.length > 0) throw new Error(r.issues.join(" "));
    return { ops: this.deps.replayed(r.ops), issues: [...resolved.issues, ...describeLost(r.lost)] };
  }
}
