import type { ProjectionState } from '@balance/core';
import { AddRow } from '../../components/Card';
import { CategoryRow } from '../../components/CategoryRow';
import { CloseIcon } from '../../components/icons';
import { t } from '../../i18n';

interface UseForRowsProps {
  id: string;
  /** A category id, or '' for any payment. */
  value: string;
  state: Pick<ProjectionState, 'categories'>;
  onChange: (value: string) => void;
}

/**
 * The category a payment detail is for, and the row that clears it: Pay suggests the detail when
 * that category holds most of what is owed. Rows of a card.
 */
export function UseForRows({ id, value, state, onChange }: UseForRowsProps) {
  const h = t.members.handles;
  return (
    <>
      <CategoryRow
        id={id}
        legend={h.useFor}
        categoryId={value}
        state={state}
        empty={h.useForNone}
        onCategory={onChange}
      />
      {value === '' ? null : (
        <li className="split-line">
          <AddRow Icon={CloseIcon} label={h.clearUseFor} onClick={() => onChange('')} />
        </li>
      )}
    </>
  );
}
