<p align="center">
  <img src="assets/banner.svg" alt="harnelik" width="100%">
</p>

<p align="center">
  <img src="https://github.com/aharwelik/harnelik/actions/workflows/ci.yml/badge.svg" alt="CI">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178c6" alt="TypeScript strict">
  <img src="https://img.shields.io/badge/node-22%2B-339933" alt="node 22+">
  <img src="https://img.shields.io/badge/model-Opus%204.8-2dd4bf" alt="Opus 4.8">
  <img src="https://img.shields.io/badge/license-MIT-22c55e" alt="MIT">
</p>

# harnelik

A **proof-carrying agent harness**. An agent step is not allowed to claim success on its own word: it must carry a machine-checkable proof of its effect, or the harness **quarantines** it. A run is certified `trustworthy` only when *every* executed step is verified. Built in strict TypeScript, with deterministic record/replay and a hard budget governor baked in.

The name is **Harness x Harwelik**. The idea is older than that: borrow *proof-carrying code* from systems research and apply it to agents — code that ships with a proof a verifier can check, rather than a promise you have to trust.

---

## The problem it solves

Autonomous agents fail in four well-documented ways: they **hallucinate success** ("done!" when it isn't), they **run away on cost**, their loops are **undebuggable**, and they **drift**. harnelik attacks the first three structurally — not with prompting, but with the harness itself:

| Failure mode | harnelik's structural answer |
|--------------|------------------------------|
| "It should work" / hallucinated success | **Proof obligations.** Each step declares `verify()`. No proof -> `unverified`. Proof fails -> `quarantined`. A run is `trustworthy` only if every step is `verified`. |
| Runaway cost | **BudgetGovernor**, checked before every step. The loop *cannot* exceed `maxUsd` / `maxTokens` — later steps are `skipped`. |
| Undebuggable, unreproducible loops | **Recorder.** Every model call is journaled; replay re-runs the exact path with zero tokens, and any divergence throws instead of silently passing. |

## The trust model

Every step ends in exactly one status:

- `verified` — ran, and its proof obligation passed (evidence attached)
- `unverified` — ran, but declared no proof (allowed, but the run can never be `trustworthy`)
- `quarantined` — ran, but its proof **failed** (the output is not to be trusted)
- `failed` — threw
- `skipped` — budget was exhausted before it ran

`report.trustworthy === true` iff at least one step ran and **all** executed steps are `verified`. That single boolean is the breakthrough: a certificate you can gate a deploy on.

## 60-second demo (no API key)

```bash
node bin/harnelik.ts demo
```

```
goal: generate a valid service config and confirm it
  [verified] generate-config - output parses as JSON
  [verified] check-port - port=8080
trustworthy: true  spent: $0 (60 tokens)
replay identical: true  (replayed from a 1-entry journal, no model calls)
```

## Use as a library

```ts
import { Harness } from './src/harness.ts';
import { BudgetGovernor } from './src/budget.ts';
import { recorded, anthropicModel } from './src/model.ts';

const harness = new Harness({ goal: 'open a PR that fixes the failing test', budget: new BudgetGovernor({ maxUsd: 0.5 }) });
const model = recorded(anthropicModel({ model: 'claude-opus-4-8' }), harness.recorder);

harness.step({
  name: 'write-patch',
  run: async () => { const r = await model.complete({ prompt: '...' }); return { output: r.text, usage: r.usage }; },
  verify: (patch) => ({ ok: String(patch).includes('diff --git'), evidence: 'output is a unified diff' }),
});

const report = await harness.execute();
if (!report.trustworthy) throw new Error('run not certified — do not ship');
```

## Why Claude Opus 4.8

harnelik is model-agnostic at the `Model` seam, and **tuned for Opus 4.8**: a premium model is exactly where a hard budget pays off, its long context lets verifiers reason over whole artifacts, and its instruction-following makes each step's output stable enough to write precise proof obligations against. `anthropicModel()` defaults to `claude-opus-4-8`.

## Verification

```bash
npm install
npx tsc --noEmit     # strict typecheck, 0 errors
node test/run.ts     # 10 passed, 0 failed (offline, no API key)
node bin/harnelik.ts demo
```

CI runs all three on every push. The harness, budget governor, recorder, and replay determinism are exercised against fakes.

> **Verification boundary (honest):** everything above runs offline. Live calls need `ANTHROPIC_API_KEY` and the optional `@anthropic-ai/sdk` peer dependency; that adapter is typechecked but not exercised against the live API in CI.

## Author

**Anthony Harwelik** — security & AI engineering
Contact: aharwelik@gmail.com · github.com/aharwelik

<sub>(c) 2026 Anthony Harwelik · MIT License · Prove the step, or it didn't happen.</sub>
