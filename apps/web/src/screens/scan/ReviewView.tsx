import { Fragment, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  MAX_ITEM_LABEL_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_YEAR,
  MIN_YEAR,
  type ScanWarning,
} from '@balance/schema';
import type { CompareSide, ItemPosition, RowChoice, StripPlacement } from '@balance/core';
import { CategoryPicker } from '../../components/CategoryPicker';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { baseTotalOf } from '../../features/currency/rate-text';
import { useDraftRate } from '../../features/currency/use-rate';
import { formatAmount } from '../../features/expenses/format';
import { DuplicateRuns, useDuplicateKeys } from './DuplicateRuns';
import { selectableMembers } from '../../features/expenses/members';
import { newPayersDraft, type PayersDraft } from '../../features/expenses/payers-draft';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import type { MarkInfo, ReviewMarks } from '../../features/scan/compare';
import { SCAN_QUANTITY_TEXT_LENGTH } from '../../features/scan/constants';
import { assignPath } from '../../features/receipt-assign/constants';
import {
  LIVE_TAX_WARNINGS,
  applyTotalFix,
  canAddLine,
  deleteLine,
  editLine,
  evaluateReview,
  type ReviewEvaluation,
  newLine,
  nextTaxCode,
  startSeveralPayers,
  taxCodesOf,
  warningPlace,
  type FieldIssue,
  type ReviewLine,
  type ReviewState,
  type WarningPlace,
} from '../../features/scan/review';
import {
  keepSummary,
  saveReceipt,
  ScanSaveError,
  type SavePictures,
} from '../../features/scan/save';
import type { PeekPicture } from '../../features/receipt-pictures/peek';
import { LinePeek, type PeekTarget } from '../receipt-pictures/LinePeek';
import {
  ReceiptViewer,
  type ViewerLine,
  type ViewerPhoto,
} from '../receipt-pictures/ReceiptViewer';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import {
  amountMessageFor,
  checkTexts,
  lineWarningText,
  structureMessage,
  warningText,
} from './review-text';
import { MoneyField, Notice, Switch } from '../expenses/fields';
import { titleMessage } from '../expenses/messages';
import { PayersField } from '../expenses/PayersField';
import { ServiceSplitField } from '../expenses/ServiceSplitField';
import { hasServiceCharge } from '../../features/expenses/service-split';
import { RateSection } from '../expenses/RateSection';
import { MergeSummary, ReaderNotes } from './MergeSummary';
import { CompareSummary, LineMark, markButtonId, TotalsMark } from './CompareMarks';
import { lineDetailsNeeded, totalsBarView } from './review-lines';
import { DeviceCheck, KeepChoices, TaxTable, TotalsList } from './ReviewSections';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { dateInZone } from '../../group/events';

const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;

const IDS = {
  currency: 'scan-currency',
  rate: 'scan-rate',
  title: 'scan-title-field',
  date: 'scan-date',
  payer: 'scan-payer',
  total: 'scan-total',
  tax: 'scan-tax',
  service: 'scan-service',
  tip: 'scan-tip',
  addLine: 'scan-add-line',
} as const;

interface ReviewViewProps {
  ctx: ExpenseScreenContext;
  state: ReviewState;
  onChange: (update: (previous: ReviewState) => ReviewState) => void;
  /** The picked photo, for "Keep the photo". Null for a receipt typed by hand or a kept draft. */
  photo: File | null;
  restored: boolean;
  onStartOver: () => void;
  /** Set when the server scan is on and the photo is still in memory. */
  onTryServer?: (() => void) | undefined;
  /** The photos of the receipt with their buttons (on-device scan). Null when none is in memory. */
  photos?: ReactNode;
  /** True when the server sends photos on to the hosted provider. Changes the words only. */
  hosted?: boolean;
  /** "Compare with ..." and what it needs. Null when no compare is offered. */
  compareEntry?: ReactNode;
  /** Where the two readers disagree, while a second reading is in memory. */
  marks?: ReviewMarks | null;
  compare?: ReviewCompareActions | undefined;
  /** The pictures of the receipt in memory: the peek, the viewer, and the keep choices. */
  pictures?: ReviewPictures | null;
}

/** The pictures of the receipt in memory while the review is open (02 Architecture 13.5). */
export interface ReviewPictures {
  /** By photo index of the list: the processed picture the reader read, for the peek. */
  strips: readonly (PeekPicture | null)[];
  /** What the viewer shows, or null when there is nothing to show. */
  viewer: {
    photos: readonly ViewerPhoto[];
    placements: readonly StripPlacement[] | null;
    kind: 'device' | 'server';
  } | null;
  /** The processed strips and their places, for "Keep the photos with the expense". Null: none. */
  save: SavePictures | null;
  /** The original photos in memory, in list order. */
  originals: readonly Blob[];
  /** Where the device reading saw the line of a compare row (for a mark with no line). */
  rowPosition?: (rowId: string) => ItemPosition | null;
}

/** What the member can do with a mark. The screen above keeps the compare state. */
export interface ReviewCompareActions {
  onPick: (rowId: string, choice: RowChoice) => void;
  /** True when the line of the row was changed by hand: taking a side asks first. */
  isEdited?: (rowId: string) => boolean;
  onSettle: (id: string) => void;
  onTotals: (side: CompareSide) => void;
  onCompareAll: () => void;
}

/** Warnings of the scan for one place, as plain text with a fixed sentence for each code. */
function Warnings({
  items,
  place,
  currency,
}: {
  items: readonly ScanWarning[];
  place: WarningPlace;
  currency: string;
}) {
  // The tax and count checks are run again on every edit and shown from there.
  const shown = items.filter(
    (w) => warningPlace(w) === place && !(LIVE_TAX_WARNINGS as readonly string[]).includes(w.code),
  );
  if (shown.length === 0) return null;
  return (
    <ul className="scan-warnings">
      {shown.map((w, i) => (
        <li key={`${w.code}-${i}`} className="scan-warning">
          <span className="scan-warning__prefix">{t.scan.warningPrefix}</span>{' '}
          {warningText(w, currency)}
        </li>
      ))}
    </ul>
  );
}

/** What the lines add up to against the printed total, in a bar that stays in view. */
function TotalsBar({ check, currency }: { check: ReviewEvaluation['check']; currency: string }) {
  const view = totalsBarView(check, currency);
  return (
    <div
      className="scan-totals-bar"
      data-state={view.state}
      data-testid="scan-totals-bar"
      aria-hidden="true"
    >
      <span className="scan-totals-bar__icon">
        {view.state === 'bad' ? '!' : view.state === 'ok' ? '\u2713' : '\u2022'}
      </span>
      <span className="scan-totals-bar__text">{view.text}</span>
    </div>
  );
}

/** The review of a receipt: edit the lines, check the total, then save and assign. */
export function ReviewView({
  ctx,
  state,
  onChange,
  photo,
  restored,
  onStartOver,
  onTryServer,
  photos = null,
  hosted = false,
  compareEntry = null,
  marks = null,
  compare,
  pictures = null,
}: ReviewViewProps) {
  const r = t.scan.review;
  const navigate = useNavigate();
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [fixNote, setFixNote] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  // Null until the person opens or closes the tax table. Then it opens by itself when a check fails.
  const [taxOpen, setTaxOpen] = useState<boolean | null>(null);
  // Quantity and coupon of a line: shut until the person opens them, unless they hold a value.
  const [detailChoice, setDetailChoice] = useState<Readonly<Record<string, boolean>>>({});

  // Marks of the compare: which panels are open, the last one visited, and where focus goes next.
  const [openMarks, setOpenMarks] = useState<Readonly<Record<string, boolean>>>({});
  const [cursor, setCursor] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [askSave, setAskSave] = useState(false);
  // A side the member chose for a line they changed by hand, waiting for a yes.
  const [confirmPick, setConfirmPick] = useState<{ id: string; choice: RowChoice } | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [lineFocus, setLineFocus] = useState<string | null>(null);

  const baseCurrency = ctx.currency;
  const { currency } = state;
  const foreign = currency !== baseCurrency;
  const groupMemberIds = useMemo(() => Object.keys(ctx.state.members), [ctx.state.members]);
  const members = useMemo(() => selectableMembers(ctx.state), [ctx.state]);
  const evaluation = useMemo(
    () => evaluateReview(state, { groupMemberIds }),
    [state, groupMemberIds],
  );
  const { check, computed, totals } = evaluation;
  const duplicateKeys = useDuplicateKeys(state);
  const reviewCtx = useMemo(() => ({ groupMemberIds }), [groupMemberIds]);
  const codes = taxCodesOf(state);
  const taxRowWarnings = evaluation.taxWarnings.filter((w) => w.code.startsWith('tax_'));
  const taxHasIssue = taxRowWarnings.length > 0 || Object.keys(evaluation.groupIssues).length > 0;
  const allAgree = check?.kind !== 'mismatch' && evaluation.taxWarnings.length === 0;
  const facts = {
    items: totals?.itemCount ?? 0,
    printedItems: state.printedItemCount,
    savings: (totals?.coupons ?? 0) + (totals?.discount ?? 0),
  };
  const today = dateInZone(ctx.timeZone);
  const rate = useDraftRate({ date: state.date, currency, baseCurrency, manual });
  const rateReady = rate.status === 'ready' ? rate : null;
  const convertible =
    rateReady === null || computed === null
      ? true
      : baseTotalOf(computed, rateReady.rate, currency, baseCurrency).ok;
  const rateBlocked = foreign && (rateReady === null || !convertible);

  useEffect(() => {
    if (focusId === null) return;
    const el = document.getElementById(markButtonId(focusId));
    el?.focus();
    el?.scrollIntoView?.({ block: 'center' });
    setFocusId(null);
  }, [focusId, state.lines]);

  // A tap on a line in the viewer: the viewer closes and the line's name field takes focus.
  useEffect(() => {
    if (lineFocus === null || viewerOpen) return;
    const el = document.getElementById(`scan-line-${lineFocus}-name`);
    el?.focus();
    el?.scrollIntoView?.({ block: 'center' });
    setLineFocus(null);
  }, [lineFocus, viewerOpen]);

  const peekOf = (position: ItemPosition | null | undefined): PeekTarget | null => {
    if (position === null || position === undefined) return null;
    const picture = pictures?.strips[position.page] ?? null;
    if (picture === null) return null;
    return {
      picture,
      index: position.page,
      box: position.box,
      ...(position.coupon === undefined ? {} : { coupon: position.coupon }),
    };
  };
  const viewerLines: ViewerLine[] = state.lines.flatMap((l) =>
    l.position === undefined
      ? []
      : [
          {
            key: l.key,
            name: l.name.trim(),
            page: l.position.page,
            box: l.position.box,
            ...(l.position.coupon === undefined ? {} : { coupon: l.position.coupon }),
          },
        ],
  );
  // The public demo group keeps no pictures (D36): nothing to upload, the reason is shown.
  const demo = useIsDemoGroup();
  const originals = demo ? [] : (pictures?.originals ?? (photo === null ? [] : [photo]));
  const savePictures = demo ? null : (pictures?.save ?? null);
  const hasStrips = (savePictures?.strips ?? []).some((x) => x !== null);
  const keep = keepSummary(state, savePictures, originals.length);

  const toggleMark = (id: string) => setOpenMarks((o) => ({ ...o, [id]: !o[id] }));
  const visit = (id: string, open = true) => {
    setCursor(id);
    setFocusId(id);
    if (open) setOpenMarks((o) => ({ ...o, [id]: true }));
  };
  const nextMark = () => {
    if (marks === null || marks.unresolved.length === 0) return;
    const order = [...marks.marks.keys(), ...(marks.totals.differs ? ['totals'] : [])];
    const from = cursor === null ? -1 : order.indexOf(cursor);
    const next =
      order.slice(from + 1).find((id) => marks.unresolved.includes(id)) ?? marks.unresolved[0];
    if (next !== undefined) visit(next);
  };
  const pick = (id: string, choice: RowChoice, confirmed = false) => {
    const current = marks?.marks.get(id)?.choice;
    if (!confirmed && choice !== current && compare?.isEdited?.(id) === true) {
      setConfirmPick({ id, choice });
      return;
    }
    setConfirmPick(null);
    compare?.onPick(id, choice);
    visit(id, true);
  };
  const markOf = (line: ReviewLine): MarkInfo | undefined =>
    line.rowId === undefined ? undefined : marks?.marks.get(line.rowId);
  const renderMark = (info: MarkInfo, position?: ItemPosition | null) => (
    <LineMark
      info={info}
      currency={currency}
      peek={peekOf(position ?? pictures?.rowPosition?.(info.row.id) ?? null)}
      confirm={confirmPick?.id === info.row.id ? confirmPick.choice : null}
      onConfirm={() => {
        if (confirmPick !== null) pick(confirmPick.id, confirmPick.choice, true);
      }}
      onCancelConfirm={() => setConfirmPick(null)}
      open={openMarks[info.row.id] === true}
      onToggle={() => {
        toggleMark(info.row.id);
        setCursor(info.row.id);
      }}
      onPick={(choice) => pick(info.row.id, choice)}
      onSettle={() => {
        compare?.onSettle(info.row.id);
        visit(info.row.id, true);
      }}
    />
  );

  // Typing in the details keeps them open, even when the value is cleared again.
  const keepOpen = (key: string) =>
    setDetailChoice((c) => (c[key] === true ? c : { ...c, [key]: true }));

  const set = (change: Partial<ReviewState>) => onChange((s) => ({ ...s, ...change }));

  const changeCurrency = (code: string) => {
    if (code === currency) return;
    setManual('');
    setManualOpen(false);
    set({ currency: code });
  };

  const setSeveral = (several: boolean) => {
    onChange((s) =>
      several ? startSeveralPayers(s, computed) : { ...s, payers: newPayersDraft() },
    );
  };

  const fix = (kind: 'adjustment_line' | 'use_computed_total') => {
    onChange((s) => applyTotalFix(s, evaluation, kind));
    setFixNote(kind === 'adjustment_line' ? r.fixAdded : r.fixApplied);
  };

  const issueText = (issue: FieldIssue | undefined, kind: 'price' | 'field'): string | null =>
    issue === undefined ? null : amountMessageFor(issue, currency, kind);

  const problem = (() => {
    if (evaluation.structure === 'RECEIPT_NO_ITEMS') return r.needLines;
    if (evaluation.structure === 'RECEIPT_TOO_MANY_ITEMS') return r.tooManyLines;
    if (evaluation.structure !== null) return structureMessage(evaluation.structure);
    if (check !== null && check.computed <= 0) return r.needPositive;
    return null;
  })();

  /** Focuses the first field with a problem: the lines come first, then the rest of the form. */
  function focusFirstProblem() {
    const first = [
      document.querySelector<HTMLElement>('.scan-lines [aria-invalid="true"]')?.id ?? null,
      evaluation.titleError ? IDS.title : null,
      evaluation.dateError ? IDS.date : null,
      evaluation.payerError ? IDS.payer : null,
      document.querySelector<HTMLElement>('[aria-invalid="true"]')?.id ?? null,
      IDS.total,
    ].find((id) => id !== null && id !== '' && document.getElementById(id) !== null);
    if (first !== undefined && first !== null) document.getElementById(first)?.focus();
  }

  async function save(event: FormEvent, forced = false) {
    event.preventDefault();
    setAttempted(true);
    setFailed(false);
    if (!evaluation.ready) {
      focusFirstProblem();
      return;
    }
    if (rateBlocked) {
      document.getElementById(`${IDS.rate}-own`)?.focus();
      return;
    }
    // Lines that the readers still disagree on are allowed, but the member is asked once.
    if (!forced && marks !== null && marks.unresolved.length > 0) {
      setAskSave(true);
      return;
    }
    setAskSave(false);
    setBusy(true);
    try {
      const expenseId = await saveReceipt({
        state,
        groupId: ctx.groupId,
        memberId: ctx.memberId,
        baseCurrency,
        groupMemberIds,
        rate: rateReady,
        photo: demo ? null : photo,
        originals,
        pictures: savePictures,
      });
      void navigate(assignPath(expenseId), { replace: true });
    } catch (error) {
      if (error instanceof ScanSaveError && error.reason === 'rate') {
        document.getElementById(`${IDS.rate}-own`)?.focus();
      }
      setFailed(true);
      setBusy(false);
    }
  }

  const titleError =
    attempted && evaluation.titleError ? titleMessage(evaluation.titleError) : null;
  const dateError = attempted && evaluation.dateError ? t.expenses.form.errors.date : null;
  const payerError = attempted && evaluation.payerError ? t.expenses.form.errors.payer : null;

  const lineLabel = (line: ReviewLine, n: number): string =>
    line.kind === 'discount' ? r.discountLabel(n) : r.lineLabel(n);
  const lineName = (line: ReviewLine): string =>
    line.name.trim() === '' ? r.unnamedLine : line.name.trim();

  return (
    <section aria-labelledby="scan-title" className="scan">
      <PageHeader
        title={r.heading}
        titleId="scan-title"
        titleFocusable
        backTo="/group/add"
        backLabel={r.back}
      />

      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        <p>
          {state.source === 'device' ? r.introDevice : state.scanned ? r.introScan : r.introHand}
        </p>
        {state.scanned ? (
          <p className="field__hint" data-testid="scan-path">
            {state.source === 'device' ? r.pathDevice : hosted ? r.pathServerHosted : r.pathServer}
          </p>
        ) : null}
        {state.source === 'server' && state.serverPhotos > 1 ? (
          <h2 className="card__title" data-testid="scan-server-photos">
            {t.scan.stitch.serverPhotos(state.serverPhotos)}
          </h2>
        ) : null}
        {marks !== null && compare !== undefined ? (
          <CompareSummary marks={marks} onNext={nextMark} onCompareAll={compare.onCompareAll} />
        ) : null}
        {state.merge !== null ? (
          <MergeSummary
            merge={state.merge}
            items={state.lines.filter((l) => l.kind === 'item').length}
          />
        ) : null}
        {state.merge === null ? <ReaderNotes notes={state.readerNotes} /> : null}
        {photos}
        {pictures?.viewer != null ? (
          <button
            type="button"
            className="button button--secondary receipt-viewer-open"
            data-testid="scan-viewer-open"
            onClick={() => setViewerOpen(true)}
          >
            {pictures.viewer.kind === 'server'
              ? t.pictures.viewer.openSent
              : t.pictures.viewer.open}
          </button>
        ) : null}
        {viewerOpen && pictures?.viewer != null ? (
          <ReceiptViewer
            photos={pictures.viewer.photos}
            placements={pictures.viewer.placements}
            lines={viewerLines}
            kind={pictures.viewer.kind}
            onLine={(key) => {
              setViewerOpen(false);
              setLineFocus(key);
            }}
            onClose={() => setViewerOpen(false)}
          />
        ) : null}
        {compareEntry}
        {(state.merge !== null || state.serverPhotos > 1) &&
        photos === null &&
        state.merge?.pieces === undefined ? (
          <p className="field__hint" data-testid="scan-photos-gone">
            {t.scan.stitch.gone}
          </p>
        ) : null}
        <DeviceCheck state={state} />
        {state.source === 'device' && state.suggestServer && onTryServer !== undefined ? (
          <div className="stack" data-testid="scan-server-offer">
            <Notice>{r.serverOffer}</Notice>
            <button
              type="button"
              className="button button--secondary button--block"
              onClick={onTryServer}
            >
              {r.tryServer}
            </button>
            <p className="field__hint" data-testid="scan-try-server-hint">
              {hosted ? r.tryServerHintHosted : r.tryServerHint}
            </p>
          </div>
        ) : null}
        {restored ? <Notice role="status">{r.restored}</Notice> : null}
        <Warnings items={state.warnings} place="general" currency={currency} />

        <div className="field">
          <CurrencyPicker
            id={IDS.currency}
            label={t.expenses.form.currency}
            value={currency}
            onChange={changeCurrency}
          />
          <Warnings items={state.warnings} place="currency" currency={currency} />
        </div>
        <RateSection
          id={IDS.rate}
          currency={currency}
          baseCurrency={baseCurrency}
          rate={rate}
          total={computed}
          manual={manual}
          onManual={setManual}
          manualOpen={manualOpen}
          onManualOpen={setManualOpen}
          today={today}
          attempted={attempted}
        />

        <section className="card scan-card" aria-labelledby="scan-items-title">
          <h2 id="scan-items-title" className="card__title">
            {r.sectionItems}
          </h2>
          <p className="field__hint">{r.linesCurrency(currency)}</p>
          <DuplicateRuns state={state} ctx={reviewCtx} onChange={onChange} />
          <ul className="scan-lines">
            {(marks?.ghosts[''] ?? []).map((g) => (
              <li
                key={`ghost-${g.row.id}`}
                className="scan-line scan-line--ghost"
                data-testid="compare-ghost-row"
              >
                {renderMark(g)}
              </li>
            ))}
            {state.lines.map((line, i) => {
              const issue = evaluation.lineIssues[line.key];
              const base = `scan-line-${line.key}`;
              const priceError = issueText(issue?.price, 'price');
              const couponIssue = issue?.coupon;
              const couponError =
                couponIssue === undefined
                  ? null
                  : couponIssue === true
                    ? r.couponTooBig
                    : r.couponInvalid;
              const isItem = line.kind === 'item';
              const showChip = isItem && (codes.length > 0 || line.taxCode !== '');
              const hasDetail = lineDetailsNeeded(line, issue);
              const hasProblem = issue?.quantity !== undefined || issue?.coupon !== undefined;
              const detailsOpen = hasProblem ? true : (detailChoice[line.key] ?? hasDetail);
              const detailsId = `${base}-more`;
              const mark = markOf(line);
              const peek = peekOf(line.position);
              return (
                <Fragment key={line.key}>
                  <li
                    className={peek === null ? 'scan-line' : 'scan-line line-peek-row'}
                    data-kind={line.kind}
                    data-mark={mark === undefined ? undefined : mark.resolved ? 'resolved' : 'open'}
                    data-duplicate={duplicateKeys.has(line.key) ? 'copy' : undefined}
                  >
                    {duplicateKeys.has(line.key) ? (
                      <span className="scan-line__duplicate">{r.duplicates.mark}</span>
                    ) : null}
                    <div className="scan-line__main">
                      {peek === null ? null : <LinePeek target={peek} />}
                      {isItem ? (
                        <span className="sr-only">{lineLabel(line, i + 1)}</span>
                      ) : (
                        <span className="scan-line__label">{lineLabel(line, i + 1)}</span>
                      )}
                      <div className="field scan-line__name">
                        <label className="sr-only" htmlFor={`${base}-name`}>
                          {r.itemName}
                        </label>
                        <input
                          id={`${base}-name`}
                          className="input"
                          value={line.name}
                          title={line.name === '' ? undefined : line.name}
                          placeholder={r.itemName}
                          maxLength={MAX_ITEM_LABEL_LENGTH}
                          autoComplete="off"
                          onChange={(e) =>
                            onChange((s) => editLine(s, line.key, { name: e.target.value }))
                          }
                          aria-invalid={issue?.name ? true : undefined}
                          aria-describedby={issue?.name ? `${base}-name-error` : undefined}
                        />
                      </div>
                      <div className="scan-line__price">
                        <MoneyField
                          id={`${base}-price`}
                          label={r.itemPrice}
                          hideLabel
                          unit=""
                          value={line.price}
                          onChange={(price) => onChange((s) => editLine(s, line.key, { price }))}
                          error={priceError}
                          hint={line.kind === 'discount' ? r.discountHint : undefined}
                        />
                      </div>
                      {showChip ? (
                        <button
                          type="button"
                          className="chip scan-chip"
                          data-code={line.taxCode === '' ? 'none' : line.taxCode}
                          aria-label={r.taxChipLabel(
                            lineName(line),
                            line.taxCode === '' ? null : line.taxCode,
                          )}
                          title={r.taxChipTitle}
                          onClick={() =>
                            onChange((s) =>
                              editLine(s, line.key, { taxCode: nextTaxCode(s, line.taxCode) }),
                            )
                          }
                        >
                          {line.taxCode === '' ? '-' : line.taxCode}
                        </button>
                      ) : null}
                      {isItem ? (
                        <button
                          type="button"
                          className="button button--secondary scan-line__more"
                          data-filled={hasDetail ? 'true' : undefined}
                          aria-expanded={detailsOpen}
                          aria-controls={detailsId}
                          aria-label={r.lineDetails(lineName(line))}
                          disabled={hasProblem}
                          onClick={() =>
                            setDetailChoice((c) => ({ ...c, [line.key]: !detailsOpen }))
                          }
                        >
                          <span aria-hidden="true">{detailsOpen ? '\u25B4' : '\u25BE'}</span>
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="button button--secondary scan-line__delete"
                        aria-label={r.deleteLine(lineName(line))}
                        onClick={() => {
                          onChange((s) => deleteLine(s, line.key));
                          document.getElementById(IDS.addLine)?.focus();
                        }}
                      >
                        {'×'}
                      </button>
                    </div>
                    {mark === undefined ? null : renderMark(mark, line.position ?? null)}
                    {issue?.name ? (
                      <p id={`${base}-name-error`} className="field__error">
                        {r.nameInvalid}
                      </p>
                    ) : null}
                    {isItem ? (
                      <div id={detailsId} className="scan-line__meta" hidden={!detailsOpen}>
                        <span className="scan-line__tag">
                          <label htmlFor={`${base}-qty`}>{r.itemQuantity}</label>
                          <input
                            id={`${base}-qty`}
                            className="input scan-line__qty"
                            inputMode="numeric"
                            autoComplete="off"
                            maxLength={SCAN_QUANTITY_TEXT_LENGTH}
                            value={line.quantity}
                            onChange={(e) => {
                              keepOpen(line.key);
                              onChange((s) =>
                                editLine(s, line.key, {
                                  quantity: e.target.value.replace(/\D/g, ''),
                                }),
                              );
                            }}
                            aria-invalid={issue?.quantity ? true : undefined}
                            aria-describedby={issue?.quantity ? `${base}-qty-error` : undefined}
                          />
                        </span>
                        <span className="scan-line__tag scan-line__coupon">
                          <span aria-hidden="true">{r.itemCoupon}</span>
                          <MoneyField
                            id={`${base}-coupon`}
                            label={r.itemCoupon}
                            hideLabel
                            unit=""
                            value={line.coupon}
                            onChange={(coupon) => {
                              keepOpen(line.key);
                              onChange((s) => editLine(s, line.key, { coupon }));
                            }}
                            error={couponError}
                          />
                        </span>
                      </div>
                    ) : null}
                    {issue?.quantity ? (
                      <p id={`${base}-qty-error`} className="field__error">
                        {r.quantityInvalid}
                      </p>
                    ) : null}
                    {line.warnings.length > 0 ? (
                      <ul className="scan-warnings">
                        {line.warnings.map((code) => (
                          <li key={code} className="scan-warning">
                            <span className="scan-warning__prefix">
                              {state.source === 'device'
                                ? t.scan.warningPrefixDevice
                                : t.scan.warningPrefix}
                            </span>{' '}
                            {lineWarningText(code, currency)}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                  {(marks?.ghosts[line.key] ?? []).map((g) => (
                    <li
                      key={`ghost-${g.row.id}`}
                      className="scan-line scan-line--ghost"
                      data-testid="compare-ghost-row"
                    >
                      {renderMark(g)}
                    </li>
                  ))}
                </Fragment>
              );
            })}
          </ul>
          <Warnings items={state.warnings} place="discount" currency={currency} />
          {canAddLine(state) ? (
            <div className="button-row">
              <button
                id={IDS.addLine}
                type="button"
                className="button button--secondary"
                onClick={() => onChange((s) => newLine(s))}
              >
                {r.addLine}
              </button>
              <button
                type="button"
                className="button button--secondary"
                onClick={() => onChange((s) => newLine(s, 'discount'))}
              >
                {r.addDiscount}
              </button>
            </div>
          ) : (
            <p className="field__hint">{r.maxLines}</p>
          )}
        </section>

        {/* Sticky while the lines scroll. The total check below has the same words for readers. */}
        <TotalsBar check={check} currency={currency} />

        {marks !== null && compare !== undefined ? (
          <TotalsMark
            marks={marks}
            open={openMarks.totals === true}
            onToggle={() => {
              toggleMark('totals');
              setCursor('totals');
            }}
            onPick={(side) => {
              compare.onTotals(side);
              visit('totals');
            }}
            onSettle={() => {
              compare.onSettle('totals');
              visit('totals');
            }}
          />
        ) : null}
        <section className="card scan-card" aria-labelledby="scan-extras-title">
          <h2 id="scan-extras-title" className="card__title">
            {r.sectionExtras}
          </h2>
          <MoneyField
            id={IDS.tax}
            label={r.tax}
            unit={currency}
            value={state.tax}
            onChange={(tax) => set({ tax })}
            error={issueText(evaluation.fieldIssues.tax, 'field')}
          />
          <Warnings items={state.warnings} place="tax" currency={currency} />
          <Switch
            label={r.taxIncluded}
            hint={r.taxIncludedHint}
            checked={state.taxIncluded}
            onChange={(taxIncluded) => set({ taxIncluded })}
          />
          <p className="field__hint" data-testid="scan-tax-mode">
            {state.taxIncluded ? r.taxModeIncluded : r.taxModeOnTop}
          </p>
          <TaxTable
            state={state}
            evaluation={evaluation}
            open={taxOpen ?? taxHasIssue}
            hasIssue={taxHasIssue}
            onOpen={setTaxOpen}
            onChange={onChange}
          />
          <MoneyField
            id={IDS.service}
            label={r.service}
            unit={currency}
            value={state.service}
            onChange={(service) => set({ service })}
            error={issueText(evaluation.fieldIssues.service, 'field')}
          />
          <Warnings items={state.warnings} place="service" currency={currency} />
          {hasServiceCharge(state.service, currency) ? (
            <ServiceSplitField
              idPrefix="scan"
              value={state.serviceSplit}
              members={members}
              fallbackMemberId={
                members.some((m) => m.id === ctx.memberId) ? ctx.memberId : (members[0]?.id ?? '')
              }
              onChange={(serviceSplit) => set({ serviceSplit })}
              error={evaluation.serviceSplitError ? t.expenses.serviceSplit.memberMissing : null}
            />
          ) : null}
          <MoneyField
            id={IDS.tip}
            label={r.tip}
            unit={currency}
            value={state.tip}
            onChange={(tip) => set({ tip })}
            error={issueText(evaluation.fieldIssues.tip, 'field')}
          />
          <Warnings items={state.warnings} place="tip" currency={currency} />
        </section>

        <section className="card scan-card" aria-labelledby="scan-total-title">
          <h2 id="scan-total-title" className="card__title">
            {r.sectionTotal}
          </h2>
          {totals !== null ? <TotalsList totals={totals} currency={currency} /> : null}
          <MoneyField
            id={IDS.total}
            label={r.total}
            unit={currency}
            hint={r.totalHint}
            value={state.total}
            onChange={(total) => {
              setFixNote(null);
              set({ total });
            }}
            error={issueText(evaluation.fieldIssues.total, 'field')}
          />
          <Warnings items={state.warnings} place="total" currency={currency} />
          <div
            role="status"
            id="scan-total-check"
            data-check={check === null ? 'none' : check.kind}
            className={`notice totals-bar ${
              check === null
                ? 'notice--warning totals-bar--bad'
                : check.kind === 'mismatch'
                  ? 'notice--error totals-bar--bad'
                  : 'notice--success totals-bar--ok'
            }`}
          >
            <span className="totals-bar__icon" aria-hidden="true">
              {check === null || check.kind === 'mismatch' ? '!' : '✓'}
            </span>
            <span>
              {check === null
                ? (problem ?? r.fixErrors)
                : check.kind === 'mismatch'
                  ? check.difference > 0
                    ? r.mismatchHigher(formatAmount(check.difference, currency))
                    : r.mismatchLower(formatAmount(-check.difference, currency))
                  : check.kind === 'match'
                    ? r.totalMatch(formatAmount(check.stated, currency))
                    : r.totalNone}
            </span>
          </div>
          {check !== null ? (
            <p className="field__hint">{r.linesSum(formatAmount(check.computed, currency))}</p>
          ) : null}
          {check?.kind === 'match' && allAgree ? (
            <p role="status" className="field__hint scan-agree" data-testid="scan-checks">
              {r.checksAgree}
            </p>
          ) : null}
          {evaluation.taxWarnings.length > 0 ? (
            <div className="stack" data-testid="scan-checks">
              <p className="field__hint">{r.checksOff}</p>
              <ul className="scan-warnings">
                {evaluation.taxWarnings.map((w, i) => (
                  <li key={`${w.code}-${w.tax_code ?? ''}-${i}`} className="scan-warning">
                    {checkTexts(w, currency, facts).join(' ')}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {check?.kind === 'mismatch' ? (
            <div className="stack">
              <button type="button" className="button" onClick={() => fix('adjustment_line')}>
                {r.fixAdjustment}
              </button>
              <p className="field__hint">{r.fixAdjustmentHint}</p>
              <button
                type="button"
                className="button button--secondary"
                onClick={() => fix('use_computed_total')}
              >
                {r.fixUseSum}
              </button>
              <p className="field__hint">{r.fixUseSumHint}</p>
            </div>
          ) : null}
          {fixNote !== null && check?.kind !== 'mismatch' ? (
            <p role="status" className="field__hint">
              {fixNote}
            </p>
          ) : null}
          {problem !== null && check !== null ? <p className="field__error">{problem}</p> : null}
        </section>

        <section className="card scan-card" aria-labelledby="scan-expense-title">
          <h2 id="scan-expense-title" className="card__title">
            {r.sectionExpense}
          </h2>
          <div className="field">
            <label className="field__label" htmlFor={IDS.title}>
              {r.description}
            </label>
            <input
              id={IDS.title}
              className="input"
              value={state.title}
              maxLength={MAX_TITLE_LENGTH}
              autoComplete="off"
              onChange={(e) => set({ title: e.target.value })}
              aria-invalid={titleError ? true : undefined}
              aria-describedby={`${IDS.title}-hint${titleError ? ` ${IDS.title}-error` : ''}`}
            />
            <p id={`${IDS.title}-hint`} className="field__hint">
              {r.titleHint}
            </p>
            {titleError ? (
              <p id={`${IDS.title}-error`} className="field__error">
                {titleError}
              </p>
            ) : null}
          </div>
          <div className="two-col">
            {state.payers.several ? null : (
              <div className="field">
                <label className="field__label" htmlFor={IDS.payer}>
                  {r.paidBy}
                </label>
                <select
                  id={IDS.payer}
                  className="input"
                  value={state.payerId}
                  onChange={(e) => set({ payerId: e.target.value })}
                  aria-invalid={payerError ? true : undefined}
                >
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                {payerError ? <p className="field__error">{payerError}</p> : null}
              </div>
            )}
            <div className="field">
              <label className="field__label" htmlFor={IDS.date}>
                {r.date}
              </label>
              <input
                id={IDS.date}
                className="input"
                type="date"
                min={MIN_DATE}
                max={MAX_DATE}
                value={state.date}
                onChange={(e) => set({ date: e.target.value })}
                aria-invalid={dateError ? true : undefined}
              />
              {dateError ? <p className="field__error">{dateError}</p> : null}
            </div>
          </div>
          <Switch
            label={t.expenses.form.payers.several}
            hint={t.expenses.form.payers.severalHint}
            checked={state.payers.several}
            onChange={setSeveral}
          />
          {evaluation.payers !== null ? (
            <PayersField
              draft={state.payers}
              evaluation={evaluation.payers}
              total={computed}
              currency={currency}
              groupMemberIds={groupMemberIds}
              members={members}
              onChange={(payers: PayersDraft) => set({ payers })}
            />
          ) : null}
          <CategoryPicker
            legend={r.category}
            name="scan-category"
            memberId={ctx.memberId}
            state={ctx.state}
            value={state.categoryId}
            onChange={(categoryId) => set({ categoryId })}
          />
          {demo ? (
            <DemoRefusal reason={t.demo.refused.pictures} />
          ) : (
            <KeepChoices
              state={state}
              hasStrips={hasStrips}
              keep={keep}
              originals={originals.length}
              onChange={set}
            />
          )}
        </section>

        {attempted && !evaluation.ready ? (
          <Notice tone="error" role="alert">
            {r.fixErrors}{' '}
            <button
              type="button"
              className="button button--ghost scan-fix-link"
              data-testid="scan-fix-link"
              onClick={focusFirstProblem}
            >
              {r.fixErrorsGo}
            </button>
          </Notice>
        ) : null}
        {failed ? (
          <Notice tone="error" role="alert">
            {r.saveFailed}
          </Notice>
        ) : null}
        {attempted && rateBlocked && evaluation.ready ? (
          <p role="alert" className="field__error">
            {t.currency.rate.saveBlocked}
          </p>
        ) : null}
        {askSave && marks !== null && marks.unresolved.length > 0 ? (
          <div className="stack" data-testid="compare-save-ask">
            <Notice role="alert">
              {marks.unresolvedLines > 0
                ? t.scan.compare.review.saveAsk(marks.unresolvedLines)
                : t.scan.compare.review.saveAskTotals}
            </Notice>
            <button
              type="button"
              className="button button--block"
              disabled={busy}
              onClick={(e) => void save(e as unknown as FormEvent, true)}
            >
              {t.scan.compare.review.saveAnyway}
            </button>
            <button
              type="button"
              className="button button--secondary button--block"
              onClick={() => {
                setAskSave(false);
                nextMark();
              }}
            >
              {t.scan.compare.review.keepChecking}
            </button>
          </div>
        ) : null}
        <p className="field__hint">{r.saveHint}</p>
        <button type="submit" className="button button--block" disabled={busy}>
          {busy ? r.saving : r.save}
        </button>
        <button
          type="button"
          className="button button--secondary button--block"
          aria-describedby="scan-start-over-hint"
          onClick={onStartOver}
        >
          {r.startOver}
        </button>
        <p id="scan-start-over-hint" className="field__hint">
          {r.startOverHint}
        </p>
      </form>
    </section>
  );
}
