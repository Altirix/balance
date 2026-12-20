import { parseAmountText } from '@balance/core';
import { newId } from '@balance/schema';
import { amountToInputText } from '../../components/money';
import { type ItemLineDraft, type ItemsDraft } from '../expenses/split';

// The same name and price printed on several places of a receipt become one line, "Tea ×3",
// that keeps each place as a part. A part split off stays apart and is never combined again.

function priceOf(line: ItemLineDraft, currency: string): number | null {
  const parsed = parseAmountText(line.price, currency, { allowNegative: true });
  return parsed.ok ? parsed.amount : null;
}

const priceText = (amount: number, currency: string) =>
  `${amount < 0 ? '-' : ''}${amountToInputText(amount, currency)}`;

export function partsOf(line: ItemLineDraft): ItemLineDraft[] {
  return line.parts ?? [line];
}

function asPart(line: ItemLineDraft): ItemLineDraft {
  const part = { ...line };
  delete part.weights;
  delete part.apart;
  return part;
}

/** One line named after the first part: prices, quantities and coupons add up; weights go. */
function joined(
  parts: ItemLineDraft[],
  assignees: string[],
  currency: string,
): ItemLineDraft | null {
  const [first] = parts;
  if (first === undefined) return null;
  if (parts.length === 1) return { ...first, assignees };
  const sum = (of: (p: ItemLineDraft) => number) => parts.reduce((n, p) => n + of(p), 0);
  const coupon = sum((p) => p.coupon ?? 0);
  return {
    ...asPart(first),
    id: newId(),
    price: priceText(
      sum((p) => priceOf(p, currency) ?? 0),
      currency,
    ),
    assignees,
    quantity: sum((p) => p.quantity ?? 1),
    ...(coupon === 0 ? {} : { coupon }),
    parts,
  };
}

/** `line` with these places, keeping its ID and people; a single line when one is left. */
export function withParts(
  line: ItemLineDraft,
  parts: ItemLineDraft[],
  currency: string,
): ItemLineDraft | null {
  if (line.parts === undefined) return parts[0] ?? null;
  const made = joined(parts, line.assignees, currency);
  return made === null || parts.length === 1 ? made : { ...made, id: line.id };
}

function sameItemKey(line: ItemLineDraft, currency: string): string | null {
  const price = priceOf(line, currency);
  const name = line.name.trim().toLocaleLowerCase();
  if (line.apart === true || line.parts !== undefined || line.assignees.length > 0) return null;
  if (name === '' || price === null || price <= 0) return null;
  return JSON.stringify([name, price, line.taxCode ?? '', line.coupon ?? 0]);
}

export function combineSameItems(items: ItemsDraft, currency: string): ItemsDraft {
  const groups = new Map<string, ItemLineDraft[]>();
  for (const line of items.lines) {
    const key = sameItemKey(line, currency);
    if (key !== null) groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  const lines = items.lines.flatMap((line) => {
    const group = groups.get(sameItemKey(line, currency) ?? '');
    if (group === undefined || group.length === 1) return [line];
    return group[0] === line ? [joined(group, [], currency) ?? line] : [];
  });
  return { ...items, lines };
}

/** "Not a Tea": the part follows the line, apart for good; both keep the people. */
export function splitOff(
  items: ItemsDraft,
  lineId: string,
  partId: string,
  currency: string,
): ItemsDraft {
  const lines = items.lines.flatMap((line) => {
    const part = line.parts?.find((p) => p.id === partId);
    if (line.id !== lineId || part === undefined) return [line];
    const rest = joined(
      partsOf(line).filter((p) => p !== part),
      line.assignees,
      currency,
    );
    return [...(rest === null ? [] : [rest]), { ...part, assignees: line.assignees, apart: true }];
  });
  return { ...items, lines };
}

export function splitAll(items: ItemsDraft, lineId: string): ItemsDraft {
  const lines = items.lines.flatMap((line) =>
    line.id === lineId && line.parts !== undefined
      ? line.parts.map((p) => ({ ...p, assignees: line.assignees, apart: true }))
      : [line],
  );
  return { ...items, lines };
}

/** "Combine with…": the joined line takes the place and name of `lineId`, the people of both. */
export function combineWith(
  items: ItemsDraft,
  lineId: string,
  otherId: string,
  currency: string,
): ItemsDraft {
  const line = items.lines.find((l) => l.id === lineId);
  const other = items.lines.find((l) => l.id === otherId);
  if (line === undefined || other === undefined || line === other) return items;
  const parts = [...partsOf(line), ...partsOf(other)].map(asPart);
  const assignees = [...new Set([...line.assignees, ...other.assignees])];
  const combined = joined(parts, assignees, currency) ?? line;
  const lines = items.lines.flatMap((l) => (l === line ? [combined] : l === other ? [] : [l]));
  return { ...items, lines };
}
