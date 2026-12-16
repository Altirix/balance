import type { ProjectionState } from '@balance/core';
import { t } from '../../i18n';
import { CategoryTile } from '../../components/CategoryTile';
import { MemberAvatar } from '../../components/MemberAvatar';
import { categoryVisual } from '../../features/categories/visual';
import { memberTones } from '../../group/local';
import type { ParsedQuery, QueryContext } from '../../features/expenses/query';
import {
  pickedOf,
  pickOperator,
  pickText,
  withoutPicked,
  withPicks,
  type PickKey,
} from '../../features/expenses/query/pick';
import { FilterSheet, type SheetOption, type SheetReadback } from './FilterSheet';

interface PickSheetProps {
  pick: PickKey;
  state: ProjectionState;
  ctx: QueryContext;
  query: string;
  parsed: ParsedQuery;
  /** How many expenses a query shows. */
  countOf: (query: string) => number;
  onSet: (query: string) => void;
  onClose: () => void;
}

/** The Category or Paid by sheet for the search as it is now (gaps 54 and 60). */
export function PickSheet({
  pick,
  state,
  ctx,
  query,
  parsed,
  countOf,
  onSet,
  onClose,
}: PickSheetProps) {
  const picked = pickedOf(parsed, pick, ctx);
  const rest = withoutPicked(query, picked);
  const countWith = (operator: string) => countOf(rest === '' ? operator : `${rest} ${operator}`);
  // The Category sheet lists the categories the group has used (board: its counts add up to
  // every expense), and any the search picks already.
  const used = (id: string) => picked.ids.includes(id) || countOf(pickOperator(pick, id, ctx)) > 0;
  const base =
    pick === 'in' ? categoryRows(state, ctx).filter((o) => used(o.id)) : memberRows(state, ctx);
  const options: SheetOption[] = base.map((o) => ({
    ...o,
    count: countWith(pickOperator(pick, o.id, ctx)),
  }));
  const nameOf = (id: string) => base.find((o) => o.id === id)?.short ?? id;
  const readback = (ids: readonly string[]): SheetReadback | null => {
    if (ids.length === 0) return null;
    const names = t.search.chips.or(ids.map(nameOf));
    return {
      label: pick === 'in' ? names : t.search.chips.paid(names),
      operator: pickText(pick, ids, ctx),
    };
  };
  const s = t.search.panel;
  return (
    <FilterSheet
      title={pick === 'in' ? s.category : s.paidBy}
      options={options}
      initial={picked.ids}
      searchLabel={pick === 'in' ? t.search.sheet.searchCategories : undefined}
      readback={readback}
      total={(ids) => countOf(withPicks(query, picked, pick, ids, ctx))}
      onApply={(ids) => {
        onSet(withPicks(query, picked, pick, ids, ctx));
        onClose();
      }}
      onClose={onClose}
    />
  );
}

/** A row before its count, and the name the readback uses ("me" for this device's member). */
type BaseRow = Omit<SheetOption, 'count'> & { short: string };

/** Top-level categories in picker order, each with its sub-categories named under it. */
function categoryRows(state: ProjectionState, ctx: QueryContext): BaseRow[] {
  return ctx.categories
    .filter((c) => c.parentId === null)
    .map((c) => ({
      id: c.id,
      name: c.label,
      short: c.label,
      sub: ctx.categories
        .filter((sub) => sub.parentId === c.id)
        .map((sub) => sub.label)
        .join(', '),
      lead: <CategoryTile visual={categoryVisual(state, c.id)} size="sheet" />,
    }));
}

/** This device's member first ("Me (Marta)"), then the others in join order. */
function memberRows(state: ProjectionState, ctx: QueryContext): BaseRow[] {
  const tones = memberTones(state);
  const me = ctx.members.filter((m) => m.id === ctx.meId);
  const others = ctx.members.filter((m) => m.id !== ctx.meId);
  return [...me, ...others].map((m) => {
    const mine = m.id === ctx.meId;
    return {
      id: m.id,
      name: mine ? t.search.sheet.me(m.name) : m.name,
      short: mine ? t.search.chips.me : m.name,
      lead: (
        <MemberAvatar name={m.name} index={tones.get(m.id) ?? 0} className="filter-sheet__avatar" />
      ),
    };
  });
}
