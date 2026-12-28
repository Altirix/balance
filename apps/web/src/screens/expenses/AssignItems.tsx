import { itemWithWords } from '@balance/core';
import { lazy, Suspense, type ComponentProps, type ReactNode } from 'react';
import { formatAmount } from '../../components/money';
import { PageHeader } from '../../components/PageHeader';
import type { MemberOption } from '../../features/expenses/data';
import {
  type ItemLineDraft,
  type ItemsDraft,
  type ItemsGap,
  namesText,
} from '../../features/expenses/split';
import { loadLazyCopy, t } from '../../i18n';
import type { StoredSource } from '../receipt-pictures/StoredPictures';
import { type ItemsFigures, ItemsCount, ItemsView, useItemsState } from './ItemsView';

type AssignItemsProps = Omit<ComponentProps<typeof ItemsView>, 'state' | 'placesOf'> & {
  /** Where kept receipt pictures load from, for the places of a saved expense's lines. */
  stored: Omit<StoredSource, 'pictures'>;
  /** The words that found this receipt in Expenses: it opens at their item. */
  find?: string;
};

/** The items screen with no receipt beside it: over the expense form, or of a saved receipt. */
export function AssignItems({ stored, find, ...view }: AssignItemsProps) {
  const { items } = view;
  const state = useItemsState(null, false, foundBy(items, find));
  return (
    <ItemsView {...view} state={state} placesOf={(line) => storedPlaces(items, stored, line)} />
  );
}

/** Assign items over the expense form (board ScanManual). */
export function FormItems(
  props: Omit<AssignItemsProps, 'header' | 'footer'> & { onDone: () => void },
) {
  const { onDone, ...view } = props;
  const c = t.sheets.items;
  return (
    <AssignItems
      {...view}
      header={
        <PageHeader
          title={c.title}
          onBack={onDone}
          action={<ItemsCount count={view.items.lines.length} />}
        />
      }
      footer={(figures) => <DoneFooter {...figures} {...view} onDone={onDone} />}
    />
  );
}

/** The search as it opens: at the item that `find` found this receipt by. */
function foundBy(items: ItemsDraft, find = '') {
  const names = items.lines.map(namesText);
  return { typed: find, at: 0, foundId: items.lines[itemWithWords(names, find)]?.id ?? null };
}

/** The line above Done: what the chosen people have, and what is left to add or over. */
function DoneFooter(props: ItemsFigures & { meId: string; currency: string; onDone: () => void }) {
  const c = t.sheets.items;
  return (
    <div className="form-actions">
      <p role="status" aria-label={c.summary} className="text-meta form-actions__summary">
        {whoseItems(props.chosen, props.meId)}{' '}
        <strong>{formatAmount(props.mine, props.currency)}</strong>
        <GapText gap={props.gap} currency={props.currency} />
      </p>
      <button
        type="button"
        className="button button--block"
        disabled={props.gap.kind === 'over'}
        onClick={props.onDone}
      >
        {c.done}
      </button>
    </div>
  );
}

function whoseItems(chosen: readonly MemberOption[], meId: string): string {
  const c = t.sheets.items;
  const [first] = chosen;
  if (first === undefined) return c.noOnes;
  if (chosen.length > 1) return c.several(chosen.length);
  return first.id === meId ? c.yours : c.theirs(first.name);
}

/** " · left to add €18.70" or " · over by €8.40", in red; nothing when the items match. */
function GapText({ gap, currency }: { gap: ItemsGap; currency: string }) {
  const c = t.sheets.items;
  if (gap.kind === 'even') return null;
  return (
    <>
      {' · '}
      {gap.kind === 'left' ? c.leftLabel : c.overLabel}{' '}
      <span className="items-view__gap">{formatAmount(gap.gap, currency)}</span>
    </>
  );
}

/** The places of a saved line read the pictures copy, which loads with the lazy screens. */
const StoredPlaces = lazy(() =>
  loadLazyCopy()
    .then(() => import('../receipt-pictures/StoredPictures'))
    .then((m) => ({ default: m.StoredPlaces })),
);

/** The kept places of a saved line, when the expense kept receipt pictures. */
function storedPlaces(
  items: ItemsDraft,
  stored: AssignItemsProps['stored'],
  line: ItemLineDraft,
): ReactNode {
  const pictures = items.receiptPictures;
  if (pictures === undefined) return undefined;
  return (
    <Suspense fallback={null}>
      <StoredPlaces source={{ ...stored, pictures }} line={line} />
    </Suspense>
  );
}
