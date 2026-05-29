// harness.ts - The proof-carrying agent harness.
//
// The core idea: a step is not allowed to claim success on its own word. Every
// step may declare a `verify` proof obligation; the harness runs it and assigns
// a status. A run is `trustworthy` only if EVERY executed step is `verified`.
// Unverified, quarantined (verify failed), and failed steps are surfaced, never
// hidden. This turns "it should work" into "here is the evidence, or it didn't
// count."
//
// Combine with the BudgetGovernor (no runaway) and Recorder (deterministic
// replay) and you get an agent loop you can trust, debug, and afford.

import { BudgetGovernor } from './budget.ts';
import { Recorder } from './recorder.ts';
import type { Usage } from './model.ts';

export interface VerifyResult { ok: boolean; evidence: string }

export interface StepContext {
  goal: string;
  prior: ReadonlyArray<StepRecord>;
  recorder: Recorder;
  budget: BudgetGovernor;
}

export interface StepResult { output: unknown; usage?: Usage }

export interface StepSpec {
  name: string;
  run: (ctx: StepContext) => Promise<StepResult> | StepResult;
  /** Proof obligation. Omit and the step is recorded as `unverified` (allowed but never `trustworthy`). */
  verify?: (output: unknown, ctx: StepContext) => Promise<VerifyResult> | VerifyResult;
}

export type StepStatus = 'verified' | 'unverified' | 'quarantined' | 'failed' | 'skipped';

export interface StepRecord {
  name: string;
  status: StepStatus;
  output: unknown;
  evidence: string;
  usage?: Usage;
}

export interface RunReport {
  goal: string;
  /** true iff at least one step ran and every executed step is `verified`. */
  trustworthy: boolean;
  steps: StepRecord[];
  counts: Record<StepStatus, number>;
  spentUsd: number;
  spentTokens: number;
}

export interface HarnessOptions {
  goal: string;
  budget?: BudgetGovernor;
  recorder?: Recorder;
}

export class Harness {
  private readonly specs: StepSpec[] = [];
  readonly budget: BudgetGovernor;
  readonly recorder: Recorder;
  private readonly goal: string;

  constructor(opts: HarnessOptions) {
    this.goal = opts.goal;
    this.budget = opts.budget ?? new BudgetGovernor();
    this.recorder = opts.recorder ?? new Recorder({ mode: 'record' });
  }

  step(spec: StepSpec): this {
    this.specs.push(spec);
    return this;
  }

  async execute(): Promise<RunReport> {
    const steps: StepRecord[] = [];

    for (const spec of this.specs) {
      if (this.budget.exhausted()) {
        steps.push({ name: spec.name, status: 'skipped', output: null, evidence: 'budget exhausted before step' });
        continue;
      }
      const ctx: StepContext = { goal: this.goal, prior: steps, recorder: this.recorder, budget: this.budget };
      let record: StepRecord;
      try {
        const result = await spec.run(ctx);
        if (result.usage) this.budget.record(result.usage.model, result.usage.inTok, result.usage.outTok);
        if (!spec.verify) {
          record = { name: spec.name, status: 'unverified', output: result.output, evidence: 'no proof obligation declared', usage: result.usage };
        } else {
          const v = await spec.verify(result.output, ctx);
          record = {
            name: spec.name,
            status: v.ok ? 'verified' : 'quarantined',
            output: result.output,
            evidence: v.evidence,
            usage: result.usage,
          };
        }
      } catch (err) {
        record = { name: spec.name, status: 'failed', output: null, evidence: err instanceof Error ? err.message : String(err) };
      }
      steps.push(record);
    }

    const counts: Record<StepStatus, number> = { verified: 0, unverified: 0, quarantined: 0, failed: 0, skipped: 0 };
    for (const s of steps) counts[s.status]++;
    const executed = steps.filter((s) => s.status !== 'skipped');
    const trustworthy = executed.length > 0 && executed.every((s) => s.status === 'verified');

    return {
      goal: this.goal,
      trustworthy,
      steps,
      counts,
      spentUsd: this.budget.spentUsd,
      spentTokens: this.budget.spentTokens,
    };
  }
}
