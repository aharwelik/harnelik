#!/usr/bin/env node
// harnelik CLI. `harnelik demo` runs a self-contained proof-carrying example
// with a deterministic fake model -- no API key required -- and then proves the
// run is replayable. This is the 60-second "see it work" path.

import { Harness } from '../src/harness.ts';
import { BudgetGovernor } from '../src/budget.ts';
import { Recorder } from '../src/recorder.ts';
import { recorded, type Model } from '../src/model.ts';

const HELP = `harnelik - a proof-carrying agent harness

USAGE:
  harnelik demo     run an offline, self-verifying example (no API key)
  harnelik --help   show this help

Use as a library to wrap your own agent steps with proof obligations,
a hard budget, and deterministic replay. See the README.`;

// Deterministic fake model: same prompt -> same output. Stands in for a real LLM.
function fakeModel(): Model {
  return {
    async complete({ prompt }) {
      const text = prompt.includes('config')
        ? '{"service":"api","port":8080}'
        : 'ok';
      return { text, usage: { model: 'fake-opus', inTok: 40, outTok: 20 } };
    },
  };
}

function buildRun(recorder: Recorder) {
  const model = recorded(fakeModel(), recorder, 'fake');
  return new Harness({ goal: 'generate a valid service config and confirm it', budget: new BudgetGovernor({ maxUsd: 0.1 }), recorder })
    .step({
      name: 'generate-config',
      run: async () => { const r = await model.complete({ prompt: 'produce a config' }); return { output: r.text, usage: r.usage }; },
      verify: (out) => { try { JSON.parse(String(out)); return { ok: true, evidence: 'output parses as JSON' }; } catch { return { ok: false, evidence: 'not valid JSON' }; } },
    })
    .step({
      name: 'check-port',
      run: ({ prior }) => {
        const cfg = JSON.parse(String(prior.find((p) => p.name === 'generate-config')?.output ?? '{}')) as { port?: number };
        return { output: cfg.port };
      },
      verify: (port) => ({ ok: Number.isInteger(port) && (port as number) > 0 && (port as number) < 65536, evidence: `port=${String(port)}` }),
    });
}

async function demo(): Promise<number> {
  const recorder = new Recorder({ mode: 'record' });
  const report = await buildRun(recorder).execute();

  console.log(`goal: ${report.goal}`);
  for (const s of report.steps) console.log(`  [${s.status}] ${s.name} - ${s.evidence}`);
  console.log(`trustworthy: ${report.trustworthy}  spent: $${report.spentUsd} (${report.spentTokens} tokens)`);

  // Prove the run replays deterministically with zero model calls.
  const replay = Recorder.fromJSON(recorder.export());
  const replayed = await buildRun(replay).execute();
  const identical = JSON.stringify(replayed.steps) === JSON.stringify(report.steps);
  console.log(`replay identical: ${identical}  (replayed from a ${recorder.journal.length}-entry journal, no model calls)`);

  return report.trustworthy && identical ? 0 : 1;
}

const cmd = process.argv[2];
if (cmd === 'demo') {
  demo().then((code) => process.exit(code)).catch((e) => { console.error(e); process.exit(1); });
} else {
  console.log(HELP);
  process.exit(cmd ? 0 : 2);
}
