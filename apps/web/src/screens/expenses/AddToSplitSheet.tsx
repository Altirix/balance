import { useId, useState, type RefObject } from 'react';
import { CloseIcon, SearchIcon } from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { useModal } from '../../components/useModal';
import type { MemberOption } from '../../features/expenses/members';
import { nameKey } from '../../group/name-check';
import { t } from '../../i18n';
import '../../styles/category-sheet.css';
import '../../styles/add-split.css';

interface AddToSplitSheetProps {
  /** Members not in the split, most often split with first. */
  members: readonly MemberOption[];
  counts: ReadonlyMap<string, number>;
  tones: ReadonlyMap<string, number>;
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
  const needle = nameKey(query.trim());
  const shown = props.members.filter((m) => needle === '' || nameKey(m.name).includes(needle));
  const all = props.members.length > 0 && picked.length === props.members.length;
  const toggle = (id: string) =>
    setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const ordered = () => props.members.map((m) => m.id).filter((id) => picked.includes(id));

  return (
    <div
      className="cat-sheet-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div
        ref={rootRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        aria-describedby={`${uid}-lead`}
        className="cat-sheet"
        onKeyDown={onKeyDown}
      >
        <span className="cat-sheet__grab" aria-hidden="true" />
        <div className="cat-sheet__head">
          <h2 id={`${uid}-title`} className="cat-sheet__title">
            {words.title}
          </h2>
          <button
            type="button"
            className="icon-button"
            aria-label={c.close}
            onClick={props.onClose}
          >
            <CloseIcon className="icon" />
          </button>
        </div>
        <p id={`${uid}-lead`} className="add-split__lead">
          {words.lead(props.members.length)}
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
          <div className="cat-card add-split__list">
            {needle === '' && words.everyone !== null ? (
              <label className="add-split__row add-split__row--all">
                <span className="add-split__name">{words.everyone}</span>
                <span className="add-split__count">{props.members.length}</span>
                <input
                  type="checkbox"
                  checked={all}
                  onChange={() => setPicked(all ? [] : props.members.map((m) => m.id))}
                />
              </label>
            ) : null}
            {shown.map((m) => {
              const n = props.counts.get(m.id) ?? 0;
              return (
                <label key={m.id} className="add-split__row">
                  <MemberAvatar name={m.name} index={props.tones.get(m.id) ?? 0} />
                  <span className="add-split__name">
                    {m.name}
                    {n > 0 ? <span className="add-split__sub">{c.splitWithYou(n)}</span> : null}
                  </span>
                  <input
                    type="checkbox"
                    checked={picked.includes(m.id)}
                    onChange={() => toggle(m.id)}
                  />
                </label>
              );
            })}
            {shown.length === 0 ? <p className="cat-sheet__empty">{c.noMatch}</p> : null}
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
      </div>
    </div>
  );
}
