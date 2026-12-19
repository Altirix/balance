import { lazy, Suspense, useRef, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { MemberAvatar } from '../MemberAvatar';
import { MemberChip } from '../MemberChip';
import { t } from '../../i18n';
import '../../styles/category-picker.css';

// "All N members…" opens the sheet, which loads when first opened.
const AddToSplitSheet = lazy(() =>
  import('./AddToSplitSheet').then((m) => ({ default: m.AddToSplitSheet })),
);

/** Chips shown before "All N members…" takes over. */
const CHIPS = 3;

/** Avatars in the "Everyone" chip. */
const STACK = 3;

/** A person the add chips and the "Add to the split" sheet offer. */
export interface PersonChip {
  id: string;
  name: string;
  /** Their place in join order. */
  tone: number;
  /** "Split with you N times". */
  count: number;
}

const NO_COUNTS: ReadonlyMap<string, number> = new Map();

export function personChips(
  members: readonly { id: string; name: string }[],
  tones: ReadonlyMap<string, number>,
  counts: ReadonlyMap<string, number> = NO_COUNTS,
): PersonChip[] {
  return members.map((m) => ({
    id: m.id,
    name: m.name,
    tone: tones.get(m.id) ?? 0,
    count: counts.get(m.id) ?? 0,
  }));
}

interface AddChipsProps {
  /** The people who can be added, in the order offered. */
  people: readonly PersonChip[];
  /** Members in the group, for "All N members…". */
  everyone: number;
  /** Name of the group of chips, and the visible words before them. */
  label: string;
  lead: string;
  /** Accessible name of the chip that adds one member. */
  chipLabel: (name: string) => string;
  /** An "Everyone" chip first, with the first avatars, when two or more members can be added. */
  everyoneChip?: boolean;
  texts?: ComponentProps<typeof AddToSplitSheet>['texts'];
  onAdd: (ids: readonly string[]) => void;
}

/**
 * The chips that add members to the split or the payers (boards AddExpenseAddPerson,
 * AddExpenseAddMany): one avatar chip per member, and past three, "All N members…", which opens
 * the sheet.
 */
export function AddChips(props: AddChipsProps) {
  const c = t.sheets.split;
  const [sheet, setSheet] = useState(false);
  const allRef = useRef<HTMLButtonElement>(null);
  const many = props.people.length > CHIPS;
  return (
    <div className="split-card__adding" role="group" aria-label={props.label}>
      <span className="split-card__adding-label" aria-hidden="true">
        {props.lead}
      </span>
      {props.everyoneChip === true && props.people.length > 1 ? (
        <button
          type="button"
          className="chip member-chip"
          aria-label={c.everyoneLabel}
          onClick={() => props.onAdd(props.people.map((m) => m.id))}
        >
          <span className="member-chip__stack" aria-hidden="true">
            {props.people.slice(0, STACK).map((m) => (
              <MemberAvatar key={m.id} name={m.name} index={m.tone} size="mini" />
            ))}
          </span>
          <span className="member-chip__name">{c.everyone}</span>
        </button>
      ) : null}
      {props.people.slice(0, CHIPS).map((m) => (
        <MemberChip
          key={m.id}
          name={m.name}
          tone={m.tone}
          aria-label={props.chipLabel(m.name)}
          onClick={() => props.onAdd([m.id])}
        />
      ))}
      {many ? (
        <button
          ref={allRef}
          type="button"
          className="chip chip--more"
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
                people={props.people}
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
