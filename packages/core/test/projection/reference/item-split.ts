import { allocate } from '../../../src/money/allocate';

/** Item split inputs, as plain data (the schema type fits). */
interface ItemInputs {
  readonly items: readonly {
    readonly price: number;
    readonly tax_code?: string | undefined;
    readonly assignees: readonly { readonly member_id: string; readonly weight: number }[];
  }[];
  readonly discount: number;
  readonly tax: number;
  readonly tax_included: boolean;
  readonly tax_groups?: readonly { readonly code: string; readonly amount: number }[] | undefined;
  readonly service?: number | undefined;
  readonly service_split?: Rule | undefined;
  readonly fees?: readonly { readonly amount: number; readonly split: Rule }[] | undefined;
  readonly tip: number;
}

type Rule =
  | { readonly mode: 'proportional' | 'equal' }
  | { readonly mode: 'member'; readonly member_id: string };

/** The fees of a receipt: its named fees, or its one service charge. */
function feesOf(inputs: ItemInputs): readonly { amount: number; split?: Rule | undefined }[] {
  return inputs.fees ?? [{ amount: inputs.service ?? 0, split: inputs.service_split }];
}

/*
 * The item split with tax groups (04 Algorithms sections 3 and 3.11), written out plainly for the
 * reference fold. It does not call the item split code of `src`; only `allocate`.
 */

function sum(values: readonly number[]): bigint {
  return values.reduce((acc, v) => acc + BigInt(v), 0n);
}

function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The broken tax group rule of a receipt, or null when every rule holds. */
export function taxRuleViolation(inputs: ItemInputs): string | null {
  const groups = inputs.tax_groups ?? [];
  const codes = groups.map((g) => g.code);
  if (new Set(codes).size !== codes.length) return 'a tax code appears twice';
  if (sum(groups.map((g) => g.amount)) > BigInt(inputs.tax)) return 'tax groups exceed the tax';
  for (const line of inputs.items) {
    if (line.tax_code !== undefined && !codes.includes(line.tax_code)) {
      return `line code ${line.tax_code} names no group`;
    }
  }
  for (const g of groups) {
    const prices = inputs.items.filter((l) => l.tax_code === g.code).map((l) => l.price);
    if (g.amount > 0 && sum(prices) <= 0n) return `group ${g.code} has tax but no value`;
  }
  return null;
}

/** Tax of each line from its group: the group amount shared by signed price. */
function lineTaxes(inputs: ItemInputs): number[] {
  const out = inputs.items.map(() => 0);
  for (const g of inputs.tax_groups ?? []) {
    if (g.amount === 0) continue;
    const at: number[] = [];
    inputs.items.forEach((l, i) => {
      if (l.tax_code === g.code) at.push(i);
    });
    const prices = at.map((i) => inputs.items[i]?.price ?? 0);
    const keys = at.map((_, k) => String(k).padStart(4, '0'));
    let parts: number[];
    if (prices.every((p) => p >= 0)) {
      parts = allocate(g.amount, keys, prices);
    } else {
      const n = sum(prices);
      const q = sum(prices.map((p) => (p < 0 ? -p : 0)));
      const negTotal = (2n * BigInt(g.amount) * q + n) / (2n * n);
      const up = allocate(
        g.amount + Number(negTotal),
        keys,
        prices.map((p) => (p > 0 ? p : 0)),
      );
      const down = allocate(
        Number(negTotal),
        keys,
        prices.map((p) => (p < 0 ? -p : 0)),
      );
      parts = up.map((v, k) => v - (down[k] ?? 0));
    }
    at.forEach((i, k) => {
      out[i] = parts[k] ?? 0;
    });
  }
  return out;
}

/** Spreads `amount` over members by `weights`, or gives 0 to all when no weight is above 0. */
function spread(amount: number, ids: readonly string[], weights: readonly number[]): number[] {
  if (!weights.some((w) => w > 0)) return ids.map(() => 0);
  return allocate(amount, ids, weights);
}

/**
 * The fees of each member (04 Algorithms 3.16, I26), written out plainly, each fee by its rule
 * and added up. In proportion to the subtotals when the rule is absent or `proportional`.
 * `equal`: one part for each member with a weight above 0 on some line. `member`: all of it to
 * that member.
 */
function serviceOf(inputs: ItemInputs, ids: readonly string[], s: readonly number[]): number[] {
  const eaters = new Set(
    inputs.items.flatMap((l) => l.assignees.filter((a) => a.weight > 0).map((a) => a.member_id)),
  );
  const total = ids.map(() => 0);
  for (const { amount, split: rule } of feesOf(inputs)) {
    const parts =
      rule === undefined || rule.mode === 'proportional'
        ? spread(amount, ids, s)
        : rule.mode === 'member'
          ? ids.map((id) => (id === rule.member_id ? amount : 0))
          : spread(
              amount,
              ids,
              ids.map((id) => (eaters.has(id) ? 1 : 0)),
            );
    parts.forEach((part, k) => (total[k] = (total[k] ?? 0) + part));
  }
  return total;
}

/** Result of `referenceReceipt`. */
export interface ReferenceReceipt {
  /** Open receipt (I21): a line with no member, or a member below 0. */
  readonly open: boolean;
  /** Share of each member in member ID order, for a complete receipt. */
  readonly shares: { member_id: string; amount: number }[];
}

/**
 * The shares of an item split whose tax rules hold: each line by its weights, the tax of a line
 * with a code by the same weights, then discount, untyped tax (over lines with no code, or all
 * lines when those carry no value), and tip over the subtotals, and the service by its rule.
 */
export function referenceReceipt(inputs: ItemInputs): ReferenceReceipt {
  const taxes = lineTaxes(inputs);
  const subtotal = new Map<string, number>();
  const untyped = new Map<string, number>();
  const coded = new Map<string, number>();
  for (const [i, line] of inputs.items.entries()) {
    const ids = line.assignees.map((a) => a.member_id);
    const weights = line.assignees.map((a) => a.weight);
    if (ids.length === 0 || sum(weights) === 0n) return { open: true, shares: [] };
    const parts = allocate(line.price, ids, weights);
    const tax = taxes[i] ?? 0;
    const taxParts = tax === 0 ? ids.map(() => 0) : allocate(tax, ids, weights);
    ids.forEach((id, k) => {
      subtotal.set(id, (subtotal.get(id) ?? 0) + (parts[k] ?? 0));
      if (line.tax_code === undefined) {
        untyped.set(id, (untyped.get(id) ?? 0) + (parts[k] ?? 0));
      }
      coded.set(id, (coded.get(id) ?? 0) + (taxParts[k] ?? 0));
    });
  }
  for (const { amount, split: rule } of feesOf(inputs)) {
    if (rule?.mode === 'member' && amount > 0 && !subtotal.has(rule.member_id)) {
      subtotal.set(rule.member_id, 0);
    }
  }
  const ids = [...subtotal.keys()].sort(byId);
  const s = ids.map((id) => subtotal.get(id) ?? 0);
  if (s.some((v) => v < 0)) return { open: true, shares: [] };
  const groupSum = (inputs.tax_groups ?? []).reduce((n, g) => n + g.amount, 0);
  const u = ids.map((id) => Math.max(untyped.get(id) ?? 0, 0));
  const discount = spread(-inputs.discount, ids, s);
  const rest = spread(inputs.tax - groupSum, ids, u.some((w) => w > 0) ? u : s);
  const service = serviceOf(inputs, ids, s);
  const tip = spread(inputs.tip, ids, s);
  const shares = ids.map((member_id, k) => {
    const tax = inputs.tax_included ? 0 : (coded.get(member_id) ?? 0) + (rest[k] ?? 0);
    const amount = (s[k] ?? 0) + (discount[k] ?? 0) + tax + (service[k] ?? 0) + (tip[k] ?? 0);
    return { member_id, amount: amount === 0 ? 0 : amount };
  });
  if (shares.some((l) => l.amount < 0)) return { open: true, shares: [] };
  return { open: false, shares };
}
