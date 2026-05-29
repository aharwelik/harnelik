// Offline test suite for harnelik. No network, no API key. Drives the real
// harness with fake models + verifiers to prove every headline guarantee.
import assert from 'node:assert';
import { BudgetGovernor } from '../src/budget.ts';
import { Recorder, ReplayMismatchError } from '../src/recorder.ts';
import { Harness } from '../src/harness.ts';
import { recorded, type Model } from '../src/model.ts';

let pass = 0, fail = 0;
async function t(name: string, fn: () => unknown | Promise<unknown>) {
  try { await fn(); console.log('  PASS  ' + name); pass++; }
  catch (e) { console.log('  FAIL  ' + name + '  -> ' + (e instanceof Error ? e.message : String(e))); fail++; }
}

const fake = (text = 'ok'): Model => ({ async complete() { return { text, usage: { model: 'fake-opus', inTok: 10, outTok: 10 } }; } });

console.log('== budget ==');
await t('records spend and exhausts at token ceiling', () => {
  const b = new BudgetGovernor({ maxTokens: 1500 });
  b.record('claude-opus-4-8', 1000, 1000);
  assert.strictEqual(b.spentTokens, 2000);
  assert.ok(b.spentUsd > 0);
  assert.strictEqual(b.exhausted(), true);
});
await t('rejects invalid ceiling', () => { assert.throws(() => new BudgetGovernor({ maxUsd: 0 })); });

console.log('== recorder ==');
await t('records then replays identical output', async () => {
  const rec = new Recorder({ mode: 'record' });
  const m = recorded(fake('hello'), rec, 'm');
  const a = await m.complete({ prompt: 'x' });
  const replay = Recorder.fromJSON(rec.export());
  const m2 = recorded(fake('DIFFERENT'), replay, 'm');
  const b = await m2.complete({ prompt: 'x' });
  assert.deepStrictEqual(b, a, 'replay must return the recorded output, not the new fake');
});
await t('throws on replay divergence', async () => {
  const rec = new Recorder({ mode: 'record' });
  const m = recorded(fake(), rec, 'm');
  await m.complete({ prompt: 'x' });
  const replay = Recorder.fromJSON(rec.export());
  const m2 = recorded(fake(), replay, 'OTHER');
  await assert.rejects(() => m2.complete({ prompt: 'x' }), ReplayMismatchError);
});

console.log('== harness: proof-carrying statuses ==');
await t('verified step -> trustworthy', async () => {
  const r = await new Harness({ goal: 'g' })
    .step({ name: 's', run: () => ({ output: 42 }), verify: (o) => ({ ok: o === 42, evidence: `got ${String(o)}` }) })
    .execute();
  assert.strictEqual(r.steps[0]!.status, 'verified');
  assert.strictEqual(r.trustworthy, true);
});
await t('failing verify -> quarantined, not trustworthy', async () => {
  const r = await new Harness({ goal: 'g' })
    .step({ name: 's', run: () => ({ output: 1 }), verify: () => ({ ok: false, evidence: 'nope' }) })
    .execute();
  assert.strictEqual(r.steps[0]!.status, 'quarantined');
  assert.strictEqual(r.trustworthy, false);
});
await t('no verifier -> unverified, not trustworthy', async () => {
  const r = await new Harness({ goal: 'g' }).step({ name: 's', run: () => ({ output: 1 }) }).execute();
  assert.strictEqual(r.steps[0]!.status, 'unverified');
  assert.strictEqual(r.trustworthy, false);
});
await t('throwing run -> failed', async () => {
  const r = await new Harness({ goal: 'g' })
    .step({ name: 's', run: () => { throw new Error('boom'); }, verify: () => ({ ok: true, evidence: '' }) })
    .execute();
  assert.strictEqual(r.steps[0]!.status, 'failed');
  assert.match(r.steps[0]!.evidence, /boom/);
});

console.log('== harness: budget halts the loop ==');
await t('exhausted budget skips later steps (anti-runaway)', async () => {
  const budget = new BudgetGovernor({ maxTokens: 100 });
  const r = await new Harness({ goal: 'g', budget })
    .step({ name: 'big', run: () => ({ output: 1, usage: { model: 'claude-opus-4-8', inTok: 100, outTok: 100 } }), verify: () => ({ ok: true, evidence: 'ok' }) })
    .step({ name: 'next', run: () => ({ output: 2 }), verify: () => ({ ok: true, evidence: 'ok' }) })
    .execute();
  assert.strictEqual(r.steps[0]!.status, 'verified');
  assert.strictEqual(r.steps[1]!.status, 'skipped');
  assert.strictEqual(r.counts.skipped, 1);
});

console.log('== harness: end-to-end replay determinism ==');
await t('record a run, replay it with a different fake, identical result', async () => {
  const build = (rec: Recorder, text: string) => {
    const m = recorded(fake(text), rec, 'm');
    void text;
    return new Harness({ goal: 'g', recorder: rec })
      .step({ name: 'gen', run: async () => { const x = await m.complete({ prompt: 'p' }); return { output: x.text, usage: x.usage }; }, verify: (o) => ({ ok: typeof o === 'string' && (o as string).length > 0, evidence: String(o) }) });
  };
  const rec = new Recorder({ mode: 'record' });
  const a = await build(rec, 'RECORDED').execute();
  const replay = Recorder.fromJSON(rec.export());
  const b = await build(replay, 'IGNORED-AT-REPLAY').execute();
  assert.deepStrictEqual(b.steps.map((s) => s.output), a.steps.map((s) => s.output));
  assert.strictEqual(b.trustworthy, true);
});

console.log(`\nResult: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
