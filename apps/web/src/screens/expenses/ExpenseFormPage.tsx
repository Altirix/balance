import type { ReactNode } from 'react';
import type { ExpenseRecord } from '@balance/core';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { isSuggestedCategory } from '../../features/categories/history';
import { currencySymbol } from '../../features/currency/format';
import type { ExpenseDraft } from '../../features/expenses/expense-draft';
import type { ExpenseForm as Form } from '../../features/expenses/form-draft';
import { memberTones } from '../../features/expenses/members';
import { payerIdsOf, type PaidBy } from '../../features/expenses/payers-draft';
import type { SplitDraft } from '../../features/expenses/split-draft';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { formatShortDate, joinNames } from '../../group/format';
import { t } from '../../i18n';
import { PhotoSection } from '../attachments/PhotoSection';
import { absentOn } from '../../components/form/absent';
import { DeleteAction } from './DeleteAction';
import { DetailsCard } from '../../components/form/DetailsCard';
import {
  expenseErrors,
  type ExpenseErrors,
  inactiveNamesOf,
  payerOptionsOf,
} from './expense-form-model';
import { FIELD_IDS } from '../../components/form/field-ids';
import { RefundedNote, SaveFooter } from './ExpenseFormParts';
import { MoneyField } from '../../components/form/fields';
import type { FormFacts } from './form-facts';
import { PayersCard } from '../../components/form/PayersCard';
import { RateCard } from './RateCard';
import { ScanBackPill, ScanEntry } from './ScanEntry';
import type { ScanStep } from './scan-step';
import { splitFooter } from '../../components/form/split-card-model';
import { SplitSection } from './SplitSection';

export interface FormPageProps {
  ctx: ExpenseScreenContext;
  form: Form;
  facts: FormFacts;
  expense: ExpenseRecord | undefined;
  scan: ScanStep | undefined;
  /** A scan's form on a wide window: the items to give out in place (board DesktopScanForm). */
  itemsInline: ReactNode;
  /** A change of the form's own state: the rate field, held photos, the view. */
  onForm: (change: (form: Form) => Form) => void;
  onPatch: (change: Partial<ExpenseDraft>) => void;
  onDate: (date: string) => void;
  onPreset: (presetId: string | null) => void;
  onSplit: (split: SplitDraft) => void;
  onCurrency: (code: string) => void;
  onSave: (form: HTMLFormElement) => Promise<void>;
}

/** The form itself (board AddExpense): the amount, the cards, the photos and Save. */
export function ExpenseFormPage(props: FormPageProps) {
  const { ctx, form, facts, expense, scan } = props;
  const { state } = ctx;
  const { draft, currency } = form;
  const { evaluation, today } = facts;
  const errors = expenseErrors(draft, evaluation, form.attempted, currency);
  const view = (kind: 'items') => props.onForm((f) => ({ ...f, view: { kind } }));
  // The line above Save. Exact amounts that do not add up say so there and in the card, not again
  // as an error under the card (board AddExpenseExact).
  const footer = splitFooter(
    draft.split,
    evaluation.split,
    evaluation.total,
    currency,
    draft.amount.trim() === '',
  );
  return (
    <section aria-labelledby="screen-title">
      <FormHeader page={props} />

      <ScanFrame
        frame={scan?.frame}
        lines={draft.split.items.lines}
        // A tap on a read line of the receipt opens its item: on a scan's form with the items in
        // place, show the Items tab; otherwise open Assign items.
        onLine={() =>
          facts.deskForm ? props.onSplit({ ...draft.split, method: 'item' }) : view('items')
        }
      >
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            props.onSave(e.currentTarget).catch(reportError);
          }}
          noValidate
        >
          {expense === undefined ? null : (
            <RefundedNote state={state} expense={expense} today={today} />
          )}
          <AmountHero page={props} error={errors.amount} />

          <DetailsCard
            title={draft.title}
            date={draft.date}
            categoryId={draft.categoryId}
            errors={{ title: errors.title, date: errors.date }}
            today={today}
            state={state}
            recent={facts.recentCategories}
            suggested={isSuggestedCategory(draft)}
            onTitle={(title) => props.onPatch({ title })}
            onDate={props.onDate}
            onCategory={(categoryId) => props.onPatch({ categoryId, categoryTouched: true })}
            onCreate={(name) => props.onForm((f) => ({ ...f, view: { kind: 'category', name } }))}
          />

          <PaymentCards page={props} errors={errors} />

          {/* A refund entered on its own before linked refunds (D39) keeps its sign: shown, not
            changed here. New refunds start from Refund on a saved expense. */}
          {draft.refund ? <p className="field__hint">{t.refunds.formNote}</p> : null}

          <SplitSection page={props} error={footer.blocked ? null : errors.split} />

          <FormPhotos page={props} />

          <InactiveNotice
            names={inactiveNamesOf(state, draft, [])}
            date={draft.date}
            today={today}
          />

          <SaveFooter
            attempted={form.attempted}
            valid={evaluation.valid}
            failed={form.save === 'idle' || form.save === 'saving' ? null : form.save}
            rateBlocked={facts.rateBlocked}
            busy={form.save === 'saving'}
            errors={errors}
            footer={footer}
            editing={expense !== undefined}
          />
        </form>
      </ScanFrame>
    </section>
  );
}

/** The rate card of a foreign currency, and the Paid by card. */
function PaymentCards({ page, errors }: { page: FormPageProps; errors: ExpenseErrors }) {
  const { ctx, form, facts } = page;
  const { draft } = form;
  const { evaluation, today } = facts;
  return (
    <>
      <RateCard
        id={FIELD_IDS.rate}
        currency={form.currency}
        baseCurrency={ctx.currency}
        rate={facts.rate}
        total={evaluation.total}
        manual={form.manual}
        onManual={(manual) => page.onForm((f) => ({ ...f, manual }))}
        manualOpen={form.manualOpen}
        onManualOpen={(manualOpen) => page.onForm((f) => ({ ...f, manualOpen }))}
        today={today}
        date={draft.date}
        attempted={form.attempted}
      />
      <PayersCard
        value={{ payerId: draft.payerId, payers: draft.payers }}
        evaluation={evaluation.payers}
        total={evaluation.total}
        currency={form.currency}
        // The list of payers also shows a payer who is no longer selectable, so no line is lost.
        members={payerOptionsOf(facts.payers, draft, ctx.state)}
        addable={facts.payers}
        pickerId={FIELD_IDS.payer}
        error={errors.payer}
        absent={absentOn(ctx.state, draft.date, payerIdsOf(draft, []), today)}
        tones={memberTones(ctx.state)}
        onChange={(next: PaidBy) => page.onPatch({ payerId: next.payerId, payers: next.payers })}
      />
    </>
  );
}

/**
 * Photos picked in the form wait as drafts until Save. Photos of the saved expense that the member
 * removes are held and go when it is saved.
 */
function FormPhotos({ page }: { page: FormPageProps }) {
  const { ctx, form } = page;
  return (
    <PhotoSection
      groupId={ctx.groupId}
      memberId={ctx.memberId}
      state={ctx.state}
      ownerType="expense"
      ownerId={form.photoOwnerId}
      draft
      discardOnLeave={false}
      held={{
        ids: new Set(form.held.map((p) => p.id)),
        onHold: (photo) => page.onForm((f) => ({ ...f, held: [...f.held, photo] })),
      }}
      coming={page.scan?.kept}
    />
  );
}

/** The header: Back, the title, and Scan or Delete. */
function FormHeader({ page }: { page: FormPageProps }) {
  const { ctx, expense, scan } = page;
  return (
    <PageHeader
      title={expense ? t.common.editExpense : t.expenses.form.titleAdd}
      backLabel={t.common.back}
      {...(scan === undefined
        ? { backTo: expense ? `/expenses/${expense.id}` : '/expenses' }
        : { onBack: scan.onBack })}
      action={
        scan !== undefined ? (
          <ScanBackPill onBack={scan.onBack} />
        ) : expense ? (
          <DeleteAction
            groupId={ctx.groupId}
            memberId={ctx.memberId}
            state={ctx.state}
            record={expense}
            today={page.facts.today}
          />
        ) : (
          <ScanEntry groupId={ctx.groupId} form={page.form} />
        )
      }
    />
  );
}

/** The amount leads, big and centred, with the currency as a pill under it (board AddExpense). */
function AmountHero({ page, error }: { page: FormPageProps; error: string | null }) {
  const { currency, draft } = page.form;
  return (
    <div className="amount-hero">
      <MoneyField
        id={FIELD_IDS.amount}
        hero
        label={t.common.amount}
        unit=""
        prefix={currencySymbol(currency)}
        placeholder="0.00"
        value={draft.amount}
        onChange={(amount) => page.onPatch({ amount })}
        error={error}
      />
      <CurrencyPicker id={FIELD_IDS.currency} pill value={currency} onChange={page.onCurrency} />
    </div>
  );
}

/**
 * Members named by the expense who are not active on its date: allowed, with a soft warning.
 * Payers only: the split card marks the people in the split itself (board AddExpenseExact).
 */
function InactiveNotice(props: { names: readonly string[]; date: string; today: string }) {
  const { names } = props;
  if (names.length === 0) return null;
  return (
    <Notice role="status" id="inactive-warning">
      {t.expenses.inactiveWarning(
        joinNames(names),
        names.length,
        formatShortDate(props.date, props.today),
      )}
    </Notice>
  );
}

/** On a wide window a scan's form sits in its desk frame, beside the receipt. */
function ScanFrame(props: {
  frame: ScanStep['frame'] | undefined;
  lines: ScanStepLines;
  onLine: () => void;
  children: ReactNode;
}) {
  return props.frame === undefined
    ? props.children
    : props.frame(props.children, props.lines, props.onLine);
}

type ScanStepLines = Parameters<ScanStep['frame']>[1];
