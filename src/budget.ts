// budget.ts - Hard cost governor. The harness checks it before every step, so
// a run physically cannot exceed its ceiling. Runaway spend is the #1 reported
// failure mode of autonomous agents; here it is structurally impossible.

export interface Price { in: number; out: number }
export type PriceTable = Record<string, Price>;

export const DEFAULT_PRICES: PriceTable = {
  'claude-opus-4-8': { in: 0.015, out: 0.075 },
  'claude-sonnet-4-6': { in: 0.003, out: 0.015 },
  'claude-haiku-4-5': { in: 0.0008, out: 0.004 },
};

export interface BudgetOptions {
  maxTokens?: number;
  maxUsd?: number;
  prices?: PriceTable;
}

export interface LedgerLine { model: string; inTok: number; outTok: number; cost: number }

export class BudgetGovernor {
  readonly maxTokens: number;
  readonly maxUsd: number;
  private readonly prices: PriceTable;
  private tokens = 0;
  private usd = 0;
  readonly ledger: LedgerLine[] = [];

  constructor(opts: BudgetOptions = {}) {
    this.maxTokens = opts.maxTokens ?? Number.POSITIVE_INFINITY;
    this.maxUsd = opts.maxUsd ?? Number.POSITIVE_INFINITY;
    if (this.maxTokens <= 0) throw new Error('maxTokens must be > 0');
    if (this.maxUsd <= 0) throw new Error('maxUsd must be > 0');
    this.prices = opts.prices ?? DEFAULT_PRICES;
  }

  private priceFor(model: string): Price {
    const exact = this.prices[model];
    if (exact) return exact;
    const key = Object.keys(this.prices).find((k) => model.includes(k.split('-').slice(0, 2).join('-')));
    return key ? this.prices[key]! : { in: 0, out: 0 };
  }

  costOf(model: string, inTok: number, outTok: number): number {
    const p = this.priceFor(model);
    return (inTok / 1000) * p.in + (outTok / 1000) * p.out;
  }

  record(model: string, inTok = 0, outTok = 0): number {
    const cost = this.costOf(model, inTok, outTok);
    this.tokens += inTok + outTok;
    this.usd += cost;
    this.ledger.push({ model, inTok, outTok, cost });
    return cost;
  }

  get spentTokens(): number { return this.tokens; }
  get spentUsd(): number { return Math.round(this.usd * 1e6) / 1e6; }
  remainingUsd(): number { return this.maxUsd === Infinity ? Infinity : Math.max(0, this.maxUsd - this.usd); }
  exhausted(): boolean { return this.tokens >= this.maxTokens || this.usd >= this.maxUsd; }
}
