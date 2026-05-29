// model.ts - Pluggable model interface + a recording wrapper + a lazy Anthropic
// adapter. The harness never talks to a provider directly; it talks to a Model,
// which keeps the core testable with a fake and makes record/replay trivial.

import type { Recorder } from './recorder.ts';

export interface Usage { model: string; inTok: number; outTok: number }
export interface ModelResponse { text: string; usage: Usage }
export interface Model {
  complete(input: { prompt: string }): Promise<ModelResponse>;
}

// Route a model's calls through the recorder so the whole run is replayable.
export function recorded(model: Model, recorder: Recorder, label = 'model'): Model {
  let i = 0;
  return {
    complete: (input) => recorder.intercept(`${label}#${i++}`, input, () => model.complete(input)),
  };
}

// Lazily-loaded Anthropic-backed model. @anthropic-ai/sdk is an optional
// peer dependency, imported only when this is actually called.
export function anthropicModel(opts: { apiKey?: string; model?: string; maxTokens?: number } = {}): Model {
  const apiKey = opts.apiKey ?? process.env.ANTHROPIC_API_KEY;
  const model = opts.model ?? 'claude-opus-4-8';
  const maxTokens = opts.maxTokens ?? 1024;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY required for the live Anthropic model');
  let sdk: { messages: { create: (args: unknown) => Promise<any> } } | null = null;
  return {
    async complete({ prompt }) {
      if (!sdk) {
        // Optional peer dependency, resolved at runtime; the string indirection
        // keeps the type-checker from requiring it to be installed.
        const spec = '@anthropic-ai/sdk';
        const mod: any = await import(spec);
        const Anthropic = mod.default ?? mod.Anthropic;
        sdk = new Anthropic({ apiKey });
      }
      const r = await sdk!.messages.create({
        model, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }],
      });
      const text = (r.content ?? []).map((b: any) => b.text ?? '').join('');
      return { text, usage: { model, inTok: r.usage?.input_tokens ?? 0, outTok: r.usage?.output_tokens ?? 0 } };
    },
  };
}
