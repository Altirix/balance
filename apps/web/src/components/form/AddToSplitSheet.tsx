import { useId, useState, type RefObject } from 'react';
import { SearchIcon } from '../icons';
import { MemberAvatar } from '../MemberAvatar';
import { useModal } from '../useModal';
import { BottomSheet } from '../BottomSheet';
import { normalizeLabel } from '@balance/schema';
import type { PersonChip } from './AddChips';
import { t } from '../../i18n';
import '../../styles/category-sheet.css';
import '../../styles/add-split.css';

interface AddToSplitSheetProps {
  /** People not in the split, most often split with first. */
  people: readonly PersonChip[];
  returnRef: RefObject<HTMLButtonElement | null>;
  /** Other words for another use, such as "Add a payer"; null leaves out that row or line. */
  texts?: SheetTexts;
  onAdd: (ids: string[]) => void;
  onClose: () => void;
}

interface SheetTexts {
  title: string;
  lead: (n: number) => string;
  everyone: string | null;
  foot: string | null;
}

/**
 * "Add to the split" (board AddExpenseMembers): everyone not in the split, with a search, an
 * "Everyone not in the split" row, a tick per person, and "Add N people".
 */
export function AddToSplitSheet(props: AddToSplitSheetProps) {
  const c = t.sheets.split;
  const words: SheetTexts = props.texts ?? {
    title: c.addTitle,
    lead: c.notIn,
    everyone: c.everyoneNotIn,
    foot: c.oftenFirst,
  };
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLInputElement>(
    props.onClose,
    false,
    props.returnRef,
  );
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<readonly string[]>([]);
  const { searching, shown } = membersMatching(props.people, query);
  const all = props.people.length > 0 && picked.length === props.people.length;
  const toggle = (id: string) =>
    setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const ordered = () => props.people.map((m) => m.id).filter((id) => picked.includes(id));

  return (
    <BottomSheet
      look="cat"
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={words.title}
      describedBy={`${uid}-lead`}
      closeLabel={t.common.close}
      portal={false}
      onClose={props.onClose}
    >
      <p id={`${uid}-lead`} className="add-split__lead">
        {words.lead(props.people.length)}
      </p>
      <label className="cat-search">
        <SearchIcon className="icon" />
        <input
          ref={keepRef}
          type="search"
          aria-label={c.search}
          placeholder={c.search}
          value={query}
          autoComplete="off"
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div className="cat-sheet__body">
        <div className="pick-list">
          {!searching && words.everyone !== null ? (
            <label className="add-split__row add-split__row--all choice-row">
              <span className="add-split__name">{words.everyone}</span>
              <span className="text-meta">{props.people.length}</span>
              <input
                type="checkbox"
                checked={all}
                onChange={() => setPicked(all ? [] : props.people.map((m) => m.id))}
              />
            </label>
          ) : null}
          {shown.map((m) => {
            const n = m.count;
            return (
              <label key={m.id} className="add-split__row choice-row">
                <MemberAvatar name={m.name} index={m.tone} />
                <span className="add-split__name">
                  {m.name}
                  {n > 0 ? (
                    <span className="text-meta add-split__sub">{c.splitWithYou(n)}</span>
                  ) : null}
                </span>
                <input
                  type="checkbox"
                  checked={picked.includes(m.id)}
                  onChange={() => toggle(m.id)}
                />
              </label>
            );
          })}
          {shown.length === 0 ? <p className="empty-line">{t.common.noMatch}</p> : null}
        </div>
        {words.foot === null ? null : (
          <p className="cat-sheet__foot add-split__foot">{words.foot}</p>
        )}
      </div>
      <div className="add-split__actions">
        <button
          type="button"
          className="button button--block"
          disabled={picked.length === 0}
          onClick={() => props.onAdd(ordered())}
        >
          {c.addPeople(picked.length)}
        </button>
      </div>
    </BottomSheet>
  );
}

const searchKey = (name: string) =>
  normalizeLabel(name).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();

/** The members whose name holds the search, case and accents ignored; all while it is empty. */
export function membersMatching<M extends { name: string }>(
  members: readonly M[],
  query: string,
): { searching: boolean; shown: M[] } {
  const needle = searchKey(query.trim());
  return {
    searching: needle !== '',
    shown: members.filter((m) => needle === '' || searchKey(m.name).includes(needle)),
  };
}
