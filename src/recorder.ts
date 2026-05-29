// recorder.ts - Deterministic record/replay for nondeterministic calls.
//
// Wrap every model call (or any side-effecting async op) in `intercept`. In
// 'record' mode the real call runs and its result is journaled. In 'replay'
// mode the journal is replayed verbatim, in order -- so an agent run becomes
// reproducible and debuggable without spending a single token, and a divergence
// from the recorded path is caught immediately instead of silently passing.

export type Mode = 'record' | 'replay';
export interface JournalEntry { key: string; input: unknown; output: unknown }

export class ReplayMismatchError extends Error {}

export class Recorder {
  mode: Mode;
  readonly journal: JournalEntry[];
  private cursor = 0;

  constructor(opts: { mode?: Mode; journal?: JournalEntry[] } = {}) {
    this.mode = opts.mode ?? 'record';
    this.journal = opts.journal ?? [];
  }

  async intercept<T>(key: string, input: unknown, fn: () => Promise<T> | T): Promise<T> {
    if (this.mode === 'replay') {
      const entry = this.journal[this.cursor++];
      if (!entry || entry.key !== key) {
        throw new ReplayMismatchError(
          `replay diverged at #${this.cursor - 1}: expected '${entry?.key ?? '<end>'}', got '${key}'`,
        );
      }
      return entry.output as T;
    }
    const output = await fn();
    this.journal.push({ key, input, output });
    return output;
  }

  reset(): void { this.cursor = 0; }
  export(): string { return JSON.stringify({ version: 1, journal: this.journal }, null, 2); }

  static fromJSON(text: string): Recorder {
    const data = JSON.parse(text) as { journal?: JournalEntry[] };
    return new Recorder({ mode: 'replay', journal: data.journal ?? [] });
  }
}
