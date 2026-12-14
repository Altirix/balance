import { useMemo } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { monthBudgets } from '../../features/categories/pages';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { todayOf } from '../../features/settlements/actions';
import { CategoryEditor } from '../categories/CategoryEditor';
import '../../styles/categories.css';

interface NewCategoryViewProps {
  ctx: ExpenseScreenContext;
  /** The picker's search text, the new category's name to start with. */
  name: string;
  onBack: () => void;
  /** The category was created: the form picks it. */
  onCreated: (categoryId: string) => void;
}

/**
 * "Create …" from the category sheet of the expense form (board CategoryPicker): the New category
 * page (board CategoryNew) over the form, which stays as it was typed. Back returns to the form;
 * Create category returns with the new category chosen.
 */
export function NewCategoryView({ ctx, name, onBack, onCreated }: NewCategoryViewProps) {
  const { state } = ctx;
  const budgets = useMemo(() => monthBudgets(state, todayOf(state)), [state]);
  return (
    <section aria-labelledby="screen-title" className="cat-page">
      <PageHeader
        title={t.categories.editor.newTitle}
        backLabel={t.expenses.common.back}
        onBack={onBack}
      />
      <CategoryEditor
        state={state}
        who={{ groupId: ctx.groupId, memberId: ctx.memberId }}
        budgets={budgets}
        editing={{ kind: 'new', parentId: null, name }}
        onDone={(_notice, _deleted, id) => (id === undefined ? onBack() : onCreated(id))}
      />
    </section>
  );
}
