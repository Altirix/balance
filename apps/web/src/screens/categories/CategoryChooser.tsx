import { FieldProblems, FieldRow, problemsOf } from '../../components/FieldRow';
import { useId, useState, type RefObject } from 'react';
import type { ProjectionState } from '@balance/core';
import { MAX_CATEGORY_NAME_LENGTH, stripForbiddenChars } from '@balance/schema';
import { AddRow, Card, Rows } from '../../components/Card';
import { BottomSheet } from '../../components/BottomSheet';
import { CategoryTile } from '../../components/CategoryTile';
import { ChevronUpIcon, SearchIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { categoryNameProblem, type CategoryOption } from '../../features/categories';
import { categoryVisual } from '../../components/category-visual';
import { t } from '../../i18n';
import { nameErrorOf } from './name-error';
import '../../styles/category-sheet.css';

interface CategoryChooserProps {
  state: ProjectionState;
  /** The top-level categories to choose from. */
  options: readonly CategoryOption[];
  /** Offers "Add new category" first, which asks for a name (card-reuse sheet 17). */
  allowNew: boolean;
  /** Offers "Top level" first, which takes one of yours out of its parent. */
  topLevel: boolean;
  returnRef: RefObject<HTMLButtonElement | null>;
  onPick: (categoryId: string) => void;
  onNew: (name: string) => void;
  onClose: () => void;
}

/**
 * The editor's category sheet (card-reuse sheet 17): a search, then one card of the top-level
 * categories in the "Who had it" layout, with "Add new category" first. That row turns the sheet
 * into a name step: a Details card with the Name and an Add button.
 */
export function CategoryChooser(props: CategoryChooserProps) {
  const e = t.categories.editor;
  const uid = useId();
  const { rootRef, onKeyDown } = useModal<HTMLDivElement>(props.onClose, false, props.returnRef);
  const [naming, setNaming] = useState(false);
  const [query, setQuery] = useState('');
  const needle = query.trim().toLocaleLowerCase();
  const shown = props.options.filter((o) => o.label.toLocaleLowerCase().includes(needle));

  return (
    <BottomSheet
      look="cat"
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={naming ? t.common.newCategory : e.category}
      closeLabel={t.common.close}
      portal={false}
      onClose={props.onClose}
    >
      {naming ? (
        <NameStep
          first={query.trim()}
          problemOf={(name) => categoryNameProblem(name, props.state, null)}
          onAdd={props.onNew}
        />
      ) : (
        <>
          <label className="cat-search">
            <SearchIcon className="icon" />
            <input
              type="search"
              aria-label={t.common.searchCategories}
              placeholder={e.search}
              value={query}
              autoComplete="off"
              onChange={(ev) => setQuery(ev.target.value)}
            />
          </label>
          <div className="cat-sheet__body">
            <Card id={`${uid}-list`} title={e.categories} count={props.options.length}>
              {props.allowNew ? <AddRow label={e.addNew} onClick={() => setNaming(true)} /> : null}
              {props.topLevel ? (
                <AddRow label={e.topLevel} Icon={ChevronUpIcon} onClick={() => props.onPick('')} />
              ) : null}
              <Rows label={e.categories}>
                {shown.map((o) => (
                  <li key={o.id}>
                    <button type="button" className="cat-choose" onClick={() => props.onPick(o.id)}>
                      <CategoryTile visual={categoryVisual(props.state, o.id)} />
                      {o.label}
                    </button>
                  </li>
                ))}
              </Rows>
            </Card>
            {shown.length === 0 ? (
              <p className="empty-line">{t.categories.picker.noMatch}</p>
            ) : null}
          </div>
        </>
      )}
    </BottomSheet>
  );
}

/** The name of a new top-level category, checked before it goes back to the editor. */
function NameStep(props: {
  first: string;
  /** Why a name is refused, or null. */
  problemOf: (name: string) => ReturnType<typeof categoryNameProblem>;
  onAdd: (name: string) => void;
}) {
  const e = t.categories.editor;
  const [name, setName] = useState(props.first);
  const [tried, setTried] = useState(false);
  const problem = props.problemOf(name);
  const error = tried || name !== '' ? nameErrorOf(problem) : null;
  return (
    <div className="cat-sheet__body">
      <Card id="category-new-details" title={e.details}>
        <Rows>
          <FieldRow
            id="category-new-name"
            label={t.common.name}
            value={name}
            placeholder={e.namePlaceholder}
            autoComplete="off"
            maxLength={MAX_CATEGORY_NAME_LENGTH}
            error={error}
            ask={t.common.ask.name}
            onChange={(ev) => setName(stripForbiddenChars(ev.target.value, false))}
          />
        </Rows>
      </Card>
      <FieldProblems problems={problemsOf([{ id: 'category-new-name', value: name, error }])} />
      <button
        type="button"
        className="button button--block cat-choose__add"
        onClick={() => {
          setTried(true);
          if (problem === null) props.onAdd(name);
        }}
      >
        {e.add}
      </button>
    </div>
  );
}
