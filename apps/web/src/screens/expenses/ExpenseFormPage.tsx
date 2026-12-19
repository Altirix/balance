import { lazy, Suspense, type ReactNode } from 'react';
import { refundStatus, type ExpenseRecord } from '@balance/core';
import { preloaded } from '../../app/lazy';
import { Link, useLocation } from '../../app/router';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { ScanIcon } from '../../components/icons';
import { FieldError, Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { CategoryRow } from '../../components/CategoryRow';
import { DetailsCard } from '../../components/form/DetailsCard';
import { FIELD_IDS } from '../../components/form/field-ids';
import { MoneyField } from '../../components/form/fields';
import { PayersCard } from '../../components/form/PayersCard';
import { splitFooter, type SplitFooter } from '../../components/form/split-card-model';
import { useCategoryGroups } from '../../features/categories';
import { isSuggestedCategory } from '../../features/categories/history';
import { currencySymbol } from '../../components/money';
import type { PresetSplit } from '@balance/schema';
import { SplitPanel } from '../../components/form/SplitPanel';
import type { ExpenseDraft } from '../../features/expenses/expense-draft';
import { absentOn, addableMembers, splitCounts } from '../../features/expenses/split-people';
import {
  createPreset,
  presetIssueMessage,
  PresetInvalidError,
  presetLine,
  presetNameProblem,
  presetSplitOf,
} from '../../features/presets';
import { PresetNotes } from '../presets/PresetNotes';
import {
  parkForm,
  type ExpenseForm as Form,
  type SaveFailure,
} from '../../features/expenses/form-draft';
import { formatAmount } from '../../components/money';
import { memberName, memberTones, membersForSplit } from '../../features/expenses/members';
import { payerIdsOf, payersCard } from '../../features/expenses/payers-draft';
import type { SplitDraft } from '../../features/expenses/split-draft';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { originState } from '../../app/up';
import { SCAN_ROUTE } from '../../features/scan/constants';
import { formatShortDate, joinNames } from '../../group/format';
import { t } from '../../i18n';
import { PhotoSection } from '../attachments/PhotoSection';
import { DeleteAction } from './DeleteAction';
import {
  expenseErrors,
  inactivePayerNames,
  payerOptionsOf,
  presetNameMessage,
  type ExpenseErrors,
  type FormFacts,
} from './form-model';
import type { ScanStep } from './scan-step';

const tf = t.expenses.form;

// The rate card shows only for another currency, so it loads then; it is preloaded for offline.
const RateSection = lazy(
  preloaded(() =>
    import('../../components/form/RateSection').then((m) => ({ default: m.RateSection })),
  ),
);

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
  // Exact amounts that do not add up say so above Save and in the card, not again under the card
  // (board AddExpenseExact).
  const footer = splitFooter(
    draft.split,
    evaluation.split,
    evaluation.total,
    currency,
    draft.amount.trim() === '',
  );
  const categories = useCategoryGroups(state, draft.categoryId);
  const page = (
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
      <div className="amount-hero">
        <MoneyField
          id={FIELD_IDS.amount}
          hero
          label={t.common.amount}
          unit=""
          prefix={currencySymbol(currency)}
          placeholder="0.00"
          value={draft.amount}
          onChange={(amount) => props.onPatch({ amount })}
          error={errors.amount}
        />
        <CurrencyPicker id={FIELD_IDS.currency} pill value={currency} onChange={props.onCurrency} />
      </div>

      <DetailsCard
        title={draft.title}
        date={draft.date}
        errors={{ title: errors.title, date: errors.date }}
        today={today}
        state={state}
        category={
          <CategoryRow
            id="expense-category"
            legend={t.common.category}
            categoryId={draft.categoryId}
            state={state}
            groups={categories}
            recent={facts.recentCategories}
            suggested={isSuggestedCategory(draft)}
            onCategory={(categoryId) => props.onPatch({ categoryId, categoryTouched: true })}
            onCreate={(name) => props.onForm((f) => ({ ...f, view: { kind: 'category', name } }))}
          />
        }
        onTitle={(title) => props.onPatch({ title })}
        onDate={props.onDate}
      />

      <PaymentCards page={props} errors={errors} />

      {/* A refund entered on its own before linked refunds (D39) keeps its sign: shown, not
            changed here. New refunds start from Refund on a saved expense. */}
      {draft.refund ? <p className="field__hint">{t.refunds.formNote}</p> : null}

      <SplitSection page={props} error={footer.blocked ? null : errors.split} />

      <PhotoSection
        groupId={ctx.groupId}
        memberId={ctx.memberId}
        state={state}
        ownerType="expense"
        ownerId={form.photoOwnerId}
        draft
        discardOnLeave={false}
        held={{
          ids: new Set(form.held.map((p) => p.id)),
          onHold: (photo) => props.onForm((f) => ({ ...f, held: [...f.held, photo] })),
        }}
        coming={scan?.kept}
      />

      <InactiveNotice names={inactivePayerNames(state, draft)} date={draft.date} today={today} />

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
  );
  // A tap on a read line of the receipt opens its item: the Items tab when the items are in
  // place, else Assign items.
  const onLine = () =>
    facts.deskForm
      ? props.onSplit({ ...draft.split, method: 'item' })
      : props.onForm((f) => ({ ...f, view: { kind: 'items' } }));
  return (
    <section aria-labelledby="screen-title">
      <FormHeader page={props} />
      {/* On a wide window a scan's form sits in its desk frame, beside the receipt. */}
      {scan === undefined ? page : scan.frame(page, draft.split.items.lines, onLine)}
    </section>
  );
}

/** Back, the title, and Scan or Delete. */
function FormHeader({ page }: { page: FormPageProps }) {
  const { ctx, expense, scan, form } = page;
  return (
    <PageHeader
      title={expense ? t.common.editExpense : tf.titleAdd}
      backLabel={t.common.back}
      {...(scan === undefined
        ? { backTo: expense ? `/expenses/${expense.id}` : '/expenses' }
        : { onBack: scan.onBack })}
      action={
        scan !== undefined ? (
          <button type="button" className="page-header__pill" onClick={scan.onBack}>
            <ScanIcon className="icon" />
            {t.expenses.scanEntry.pill}
          </button>
        ) : expense ? (
          <DeleteAction
            groupId={ctx.groupId}
            memberId={ctx.memberId}
            state={ctx.state}
            record={expense}
            today={page.facts.today}
          />
        ) : (
          <ScanEntry groupId={ctx.groupId} form={form} />
        )
      }
    />
  );
}

/** The rate card of a foreign currency, and the Paid by card. */
function PaymentCards({ page, errors }: { page: FormPageProps; errors: ExpenseErrors }) {
  const { ctx, form, facts } = page;
  const { draft } = form;
  const { evaluation, today } = facts;
  return (
    <>
      {facts.rate.status === 'same' ? null : (
        <Suspense fallback={null}>
          <RateSection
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
        </Suspense>
      )}
      <PayersCard
        {...payersCard(
          { payerId: draft.payerId, payers: draft.payers },
          payerOptionsOf(facts.payers, draft, ctx.state),
          (next) => page.onPatch({ payerId: next.payerId, payers: next.payers }),
        )}
        evaluation={evaluation.payers}
        total={evaluation.total}
        currency={form.currency}
        addable={facts.payers}
        pickerId={FIELD_IDS.payer}
        error={errors.payer}
        absent={absentOn(ctx.state, draft.date, payerIdsOf(draft, []), today)}
        tones={memberTones(ctx.state)}
      />
    </>
  );
}

/** The Preset ▾ menu loads on first open, with its styles. */
const PresetMenu = lazy(() => import('../presets/PresetMenu'));

/** The Items tab loads when first chosen, with its styles. */
const ItemsCard = lazy(() => import('./ItemsCard').then((m) => ({ default: m.ItemsCard })));

/**
 * The split card with what it needs from the group: who can be added, most often split with
 * first; who is not in the group on the date; the preset menu and its notes; the Items tab.
 */
function SplitSection({ page, error }: { page: FormPageProps; error: string | null }) {
  const { ctx, form, facts, expense, scan } = page;
  const { state } = ctx;
  const { draft, currency } = form;
  const { evaluation, today, livePreset } = facts;
  const split = draft.split;
  const counts = splitCounts(state, ctx.memberId);
  const members = membersForSplit(state, draft.date, split.included);
  // Everyone on a line of the receipt, also those who left since.
  const itemMembers = membersForSplit(state, draft.date, [
    ...split.included,
    ...split.items.lines.flatMap((l) => l.assignees),
  ]);
  const activeIds = membersForSplit(state, draft.date, []).map((m) => m.id);

  const shares = presetSplitOf(evaluation.split.split);
  const p = t.presets.picker;
  return (
    <SplitPanel
      split={split}
      evaluation={evaluation.split}
      total={evaluation.total}
      currency={currency}
      members={members}
      addable={addableMembers(members, split.included, counts)}
      counts={counts}
      tones={memberTones(state)}
      absent={absentOn(state, draft.date, split.included, today)}
      presetLabel={p.trigger(livePreset?.data.name ?? p.none)}
      presetMenu={(close) => (
        <Suspense fallback={null}>
          <PresetMenu
            presets={facts.presets}
            chosenId={livePreset?.id ?? null}
            onChoose={(id) => {
              page.onPreset(id);
              close();
            }}
            lineOf={(preset) => presetLine(preset, (id) => memberName(state, id), activeIds)}
            onSave={
              split.method === 'exact'
                ? null
                : (name) =>
                    shares === null
                      ? Promise.resolve(t.presets.saveAs.unavailable)
                      : savePreset(ctx, name, shares)
            }
            canSave={shares !== null && evaluation.split.valid}
          />
        </Suspense>
      )}
      presetNotes={
        <PresetNotes
          chosen={livePreset}
          edited={draft.presetEdited}
          application={facts.application}
          dateLabel={formatShortDate(draft.date, today)}
          memberName={(id) => memberName(state, id)}
        />
      }
      items={
        <Suspense fallback={null}>
          {page.itemsInline ?? (
            <ItemsCard
              split={split}
              evaluation={evaluation.split}
              currency={currency}
              members={itemMembers}
              onOpen={() => page.onForm((f) => ({ ...f, view: { kind: 'items' } }))}
              scan={
                expense || scan !== undefined ? null : (
                  <ScanEntry groupId={ctx.groupId} form={form} row />
                )
              }
            />
          )}
        </Suspense>
      }
      error={error}
      onChange={page.onSplit}
    />
  );
}

/** "Save as preset" from the preset menu: null when saved, else why not. */
async function savePreset(
  ctx: ExpenseScreenContext,
  name: string,
  split: PresetSplit,
): Promise<string | null> {
  const problem = presetNameProblem(name, ctx.state, null);
  if (problem !== null) return presetNameMessage(problem);
  try {
    await createPreset({ groupId: ctx.groupId, memberId: ctx.memberId }, { name, split });
    return null;
  } catch (error) {
    return error instanceof PresetInvalidError
      ? presetIssueMessage(error.issue)
      : t.common.changeNotSaved;
  }
}

/** Payers only: the split card marks the people in the split itself (board AddExpenseExact). */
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

/**
 * Scan from the form: the "Scan" pill in the header, or the "Scan the receipt" row on the Items
 * tab (board AddExpenseItemsNew). Both park the form as typed, and the scan merges it back.
 */
function ScanEntry(props: { groupId: string; form: Form; row?: boolean }) {
  const location = useLocation();
  const state = { ...originState(location), parkedKey: location.key };
  const park = () => parkForm(location.key, props.groupId, props.form);
  if (props.row === true) {
    return (
      <Link className="add-row" to={SCAN_ROUTE} state={state} onClick={park}>
        <ScanIcon className="icon" />
        {t.sheets.items.scan}
      </Link>
    );
  }
  return (
    <>
      <Link
        className="page-header__pill"
        to={SCAN_ROUTE}
        state={state}
        aria-label={t.common.scanReceipt}
        aria-describedby="scan-entry-hint"
        onClick={park}
      >
        <ScanIcon className="icon" />
        {t.expenses.scanEntry.pill}
      </Link>
      <span id="scan-entry-hint" className="sr-only">
        {t.expenses.scanEntry.hint}
      </span>
    </>
  );
}

/** Why the save stopped, the summary line and Save. */
function SaveFooter(props: {
  attempted: boolean;
  valid: boolean;
  failed: SaveFailure | null;
  rateBlocked: boolean;
  busy: boolean;
  errors: ExpenseErrors;
  footer: SplitFooter;
  editing: boolean;
}) {
  const { attempted, valid, failed, footer } = props;
  const payersReason = props.errors.payers;
  // A failed save or fields to fix replace the summary line (boards EditExpenseFixErrors,
  // EditExpenseFailed).
  const problem =
    failed === 'storageFull'
      ? tf.saveFailedStorageFull
      : failed !== null
        ? tf.saveFailed
        : attempted && !valid
          ? tf.fixErrors
          : null;
  return (
    <>
      <FieldError>
        {attempted && props.rateBlocked && valid && t.currency.rate.saveBlocked}
      </FieldError>
      {payersReason ? (
        <p id="save-blocked" className="field__error">
          {tf.payers.saveBlocked(payersReason)}
        </p>
      ) : null}
      <div className="form-actions">
        {problem === null ? (
          <p id="save-summary" className="form-actions__summary">
            {footer.text}
          </p>
        ) : (
          <p id="save-summary" role="alert" className="form-actions__problem">
            {problem}
          </p>
        )}
        <button
          type="submit"
          className="button button--block"
          disabled={props.busy || payersReason !== null || footer.blocked}
          aria-describedby={payersReason ? 'save-blocked' : 'save-summary'}
        >
          {props.busy
            ? t.common.saving
            : failed !== null
              ? t.common.tryAgain
              : props.editing
                ? tf.saveChanges
                : tf.save}
        </button>
      </div>
    </>
  );
}

/** What linked refunds gave back (board EditExpenseRefunded): the amount cannot go below it (I29). */
function RefundedNote(props: {
  state: FormPageProps['ctx']['state'];
  expense: ExpenseRecord;
  today: string;
}) {
  const status = refundStatus(props.state, props.expense.id);
  if (status === null || status.refunded <= 0) return null;
  const last = status.refunds.at(-1)?.data.expense_date ?? props.expense.data.expense_date;
  return (
    <p role="status" className="form-note form-note--warning">
      {t.refunds.formRefunded(
        formatAmount(status.refunded, props.expense.data.currency),
        status.refunds.length,
        formatShortDate(last, props.today),
      )}
    </p>
  );
}
