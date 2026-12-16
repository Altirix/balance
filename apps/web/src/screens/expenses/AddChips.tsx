import { lazy, Suspense, useRef, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import type { MemberOption } from '../../features/expenses/members';
import { t } from '../../i18n';
import '../../styles/category-picker.css';

// "All N members…" opens the sheet, which loads when first opened.
const AddToSplitSheet = lazy(() =>
  import('./AddToSplitSheet').then((m) => ({ default: m.AddToSplitSheet })),
);

/** Chips shown before "All N members…" takes over. */
const CHIPS = 3;

interface AddChipsProps {
  members: readonly MemberOption[];
  /** Members in the group, for "All N members…". */
  everyone: number;
  counts: ReadonlyMap<string, number>;
  tones: ReadonlyMap<string, number>;
  /** Name of the group of chips, and the visible words before them. */
  label: string;
  lead: string;
  /** Accessible name of the chip that adds one member. */
  chipLabel: (name: string) => string;
  /** A "+ Everyone" chip first, when two or three members can be added. */
  everyoneChip?: boolean;
  texts?: ComponentProps<typeof AddToSplitSheet>['texts'];
  onAdd: (ids: readonly string[]) => void;
}

/**
 * The chips that add members to the split or the payers (boards AddExpenseAddPerson,
 * AddExpenseAddMany): one per member, and past three, "All N members…", which opens the sheet.
 */
export function AddChips(props: AddChipsProps) {
  const c = t.sheets.split;
  const [sheet, setSheet] = useState(false);
  const allRef = useRef<HTMLButtonElement>(null);
  const many = props.members.length > CHIPS;
  return (
    <div className="split-card__adding" role="group" aria-label={props.label}>
      <span className="split-card__adding-label" aria-hidden="true">
        {props.lead}
      </span>
      {props.everyoneChip === true && !many && props.members.length > 1 ? (
        <button
          type="button"
          className="cat-chip split-chip--all"
          aria-label={c.everyoneLabel}
          onClick={() => props.onAdd(props.members.map((m) => m.id))}
        >
          {c.everyone}
        </button>
      ) : null}
      {props.members.slice(0, CHIPS).map((m) => (
        <button
          key={m.id}
          type="button"
          className="cat-chip"
          aria-label={props.chipLabel(m.name)}
          onClick={() => props.onAdd([m.id])}
        >
          {c.addOne(m.name)}
        </button>
      ))}
      {many ? (
        <button
          ref={allRef}
          type="button"
          className="cat-chip cat-chip--more"
          aria-haspopup="dialog"
          onClick={() => setSheet(true)}
        >
          {c.allMembers(props.everyone)}
        </button>
      ) : null}
      {sheet
        ? createPortal(
            <Suspense fallback={null}>
              <AddToSplitSheet
                members={props.members}
                counts={props.counts}
                tones={props.tones}
                {...(props.texts === undefined ? {} : { texts: props.texts })}
                returnRef={allRef}
                onClose={() => setSheet(false)}
                onAdd={(ids) => {
                  setSheet(false);
                  props.onAdd(ids);
                }}
              />
            </Suspense>,
            document.body,
          )
        : null}
    </div>
  );
}
