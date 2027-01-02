/**
 * Design rules of one open document: keeps the list, checks it after an edit
 * when the model is quick to measure, and answers the tolerance analysis. Takes
 * its file, kernel and messages from the provider, so it runs in a unit test.
 */
import { judgeRule, ruleLimits, validateRules, type DesignRule } from "./designRules";
import type { ParamVariable } from "./editVariables";
import type { HostToWebview, Part, WebviewToHost } from "./protocol";
import { analyseTolerances, pointOf, type TolerancePoint } from "./toleranceAnalysis";
import type { RuleReadings } from "./ruleMeasure";

/** A check that takes longer than this is not repeated after every edit. */
export const QUICK_CHECK_MS = 1500;

export interface RulesHostDeps {
  post(msg: HostToWebview): void;
  /** Measures the edited model, with some variables held at other values when `overrides` is given. */
  measure(rules: DesignRule[], overrides?: Record<string, number>): Promise<RuleReadings>;
  /** The variables in effect, with the active configuration applied. */
  variables(): ParamVariable[];
  save(rules: DesignRule[]): Promise<void>;
  /** Runs `task` with a progress notice. `cancelled` turns true when the person stops it. */
  progress<T>(task: (report: (done: number) => void, cancelled: () => boolean) => Promise<T>): PromiseLike<T>;
}

type Analysis = Extract<WebviewToHost, { type: "toleranceRequest" }>;

export class RulesHost {
  private list: DesignRule[] = [];
  /** Moves on with every change, so that a check knows when its answer is old. */
  private version = 0;
  private running = false;
  private again = false;
  private tookMs = 0;

  constructor(private readonly deps: RulesHostDeps) {}

  get rules(): DesignRule[] { return this.list; }

  /** Takes the list from the file: on opening, and when another program changed it. */
  adopt(rules: DesignRule[]): void {
    if (JSON.stringify(rules) === JSON.stringify(this.list)) return;
    this.list = rules;
    this.version++;
    this.deps.post({ type: "designRules", rules });
    void this.check();
  }

  /** The panel added, changed or deleted a rule. */
  async change(raw: unknown): Promise<void> {
    this.list = validateRules(raw);
    this.version++;
    this.deps.post({ type: "designRules", rules: this.list });
    await this.deps.save(this.list);
    await this.check();
  }

  /** The ids of `before` after an edit. Rules added while the edit ran were written against the new model already. */
  moved(before: readonly DesignRule[], after: readonly DesignRule[]): boolean {
    const to = new Map(before.map((r, i) => [JSON.stringify(r), after[i]!]));
    const next = this.list.map((r) => to.get(JSON.stringify(r)) ?? r);
    if (JSON.stringify(next) === JSON.stringify(this.list)) return false;
    this.list = next;
    this.deps.post({ type: "designRules", rules: next });
    return true;
  }

  /** The model changed. Quick models are checked at once, slow ones are marked out of date. */
  edited(): void {
    if (!this.list.length) return;
    this.version++;
    const quick = this.tookMs <= QUICK_CHECK_MS;
    this.deps.post({ type: "designRulesOutdated", checking: quick });
    if (quick) void this.check();
  }

  /** The Parts changed. A colour or a mesh size does not matter to a rule, what a Part holds and its density do. */
  partsEdited(before: readonly Part[], after: readonly Part[]): void {
    const seen = (parts: readonly Part[]) => JSON.stringify(parts.map((p) => [p.id, p.name, p.density, p.volumes, p.surfaces, p.lines, p.points]));
    if (seen(before) !== seen(after)) this.edited();
  }

  /** One check at a time: a change that arrives meanwhile causes one more. */
  async check(): Promise<void> {
    if (this.running) { this.again = true; return; }
    this.running = true;
    try {
      do {
        this.again = false;
        await this.checkOnce();
      } while (this.again && this.tookMs <= QUICK_CHECK_MS);
    } finally { this.running = false; }
  }

  private async checkOnce(): Promise<void> {
    const version = this.version, rules = this.list;
    if (!rules.length) return;
    try {
      const { readings, skipped, ms } = await this.deps.measure(rules);
      this.tookMs = ms;
      if (version === this.version) this.deps.post({ type: "designRulesResult", results: rules.map((r, i) => judgeRule(r, readings[i]!)), skipped });
    } catch (e) {
      if (version === this.version) this.deps.post({ type: "designRulesError", message: (e as Error).message });
    }
  }

  async analyse(msg: Analysis): Promise<void> {
    try {
      const rule = validateRules([msg.rule])[0];
      if (!rule) throw new Error("This measurement cannot be read.");
      const report = await this.deps.progress((done, cancelled) => {
        let count = 0;
        return analyseTolerances(this.deps.variables(), async (values) => {
          const points: TolerancePoint[] = [];
          for (const v of values) {
            if (cancelled()) throw new Error("Cancelled.");
            points.push(pointOf(await this.deps.measure([rule], v)));
            done(++count);
          }
          return points;
        }, msg.limited ? ruleLimits(rule) : {});
      });
      this.deps.post({ type: "toleranceResult", requestId: msg.requestId, quantity: rule.quantity, report });
    } catch (e) {
      this.deps.post({ type: "toleranceError", requestId: msg.requestId, message: (e as Error).message });
    }
  }
}
