/**
 * Exploded views and the questions "can it come out?" and "in what order?" for
 * one open document. Takes its file, kernel and messages from the provider, so
 * it runs in a unit test.
 */
import type { PlanReport, RemovalOptions, RemovalReport, UnitSpec } from "./disassemblyHost";
import { stepFromPlan, unitNamed, unitsOf, validateExplodedViews, type ExplodedView } from "./explodedViews";
import type { HostToWebview, Part, WebviewToHost } from "./protocol";

export interface AssemblyHostDeps {
  post(msg: HostToWebview): void;
  parts(): readonly Part[];
  check(units: UnitSpec[], moving: string, options: RemovalOptions): Promise<RemovalReport>;
  plan(units: UnitSpec[], options: RemovalOptions & { base?: string }): Promise<PlanReport>;
  save(): Promise<void>;
}

type Asked<T extends WebviewToHost["type"]> = Extract<WebviewToHost, { type: T }>;

export class AssemblyHost {
  private list: ExplodedView[] = [];

  constructor(private readonly deps: AssemblyHostDeps) {}

  get views(): ExplodedView[] { return this.list; }

  /** Takes the list from the file: on opening, and when another program changed it. */
  adopt(views: ExplodedView[]): void {
    if (JSON.stringify(views) === JSON.stringify(this.list)) return;
    this.list = views;
    this.deps.post({ type: "explodedViews", views });
  }

  /** The panel added, changed or deleted a view. */
  async change(raw: unknown): Promise<void> {
    this.list = validateExplodedViews(raw);
    this.deps.post({ type: "explodedViews", views: this.list });
    await this.deps.save();
  }

  /** The solids of `before` after an edit. Views saved while the edit ran name the new ones already. */
  moved(before: readonly ExplodedView[], after: readonly ExplodedView[]): boolean {
    const to = new Map(before.map((v, i) => [JSON.stringify(v), after[i]!])), next = this.list.map((v) => to.get(JSON.stringify(v)) ?? v);
    if (JSON.stringify(next) === JSON.stringify(this.list)) return false;
    this.adopt(next);
    return true;
  }

  async removal(msg: Asked<"removalRequest">): Promise<void> {
    await this.answer(msg.requestId, async () => {
      const parts = [...this.deps.parts()], units = unitsOf(parts);
      const report = await this.deps.check(units, unitNamed(msg.part, parts), { ...(msg.allowance === undefined ? {} : { allowance: msg.allowance }) });
      const after = report.after && { before: report.after.before.map((s) => stepFromPlan(s, parts)), ...(report.after.then ? { then: stepFromPlan(report.after.then, parts) } : {}) };
      this.deps.post({ type: "removalResult", requestId: msg.requestId, part: msg.part, report: { ...report, ...(after ? { after } : { after: undefined }) } });
    });
  }

  async plan(msg: Asked<"disassemblyRequest">): Promise<void> {
    await this.answer(msg.requestId, async () => {
      const parts = [...this.deps.parts()];
      const { steps, ...report } = await this.deps.plan(unitsOf(parts), { ...(msg.allowance === undefined ? {} : { allowance: msg.allowance }), ...(msg.base ? { base: unitNamed(msg.base, parts) } : {}) });
      this.deps.post({ type: "disassemblyResult", requestId: msg.requestId, steps: steps.map((s) => stepFromPlan(s, parts)), report });
    });
  }

  private async answer(requestId: string, run: () => Promise<void>): Promise<void> {
    try { await run(); } catch (e) { this.deps.post({ type: "assemblyError", requestId, message: (e as Error).message }); }
  }
}
