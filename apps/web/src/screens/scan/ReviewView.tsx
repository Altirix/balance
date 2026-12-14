import { Fragment, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from '../../app/router';
import type { ItemPosition, StripPlacement } from '@balance/core';
import { useCategoryHistory } from '../../features/categories/suggest';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { rateBlocks } from '../../features/currency/rate-text';
import { useDraftRate } from '../../features/currency/use-rate';
import { DuplicateRuns, useDuplicateKeys } from './DuplicateRuns';
import { selectableMembers, type MemberOption } from '../../features/expenses/members';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import type { ReviewMarks } from '../../features/scan/compare';
import { assignPath } from '../../features/receipt-assign/constants';
import {
  applyTotalFix,
  canAddLine,
  evaluateReview,
  type ReviewEvaluation,
  newLine,
  taxCodesOf,
  type ReviewLine,
  type ReviewState,
} from '../../features/scan/review';
import {
  keepSummary,
  saveReceipt,
  ScanSaveError,
  type SavePictures,
} from '../../features/scan/save';
import type { PeekPicture } from '../../features/receipt-pictures/peek';
import {
  ReceiptViewer,
  type ViewerLine,
  type ViewerPhoto,
} from '../receipt-pictures/ReceiptViewer';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { MoneyField, Notice, Switch } from '../expenses/fields';
import { ServiceSplitField } from '../expenses/ServiceSplitField';
import { hasServiceCharge } from '../../features/expenses/service-split';
import { RateSection } from '../expenses/RateSection';
import { MergeSummary, ReaderNotes } from './MergeSummary';
import { CompareSummary } from './CompareMarks';
import { totalsBarView } from './review-lines';
import { DeviceCheck, KeepChoices, TaxTable } from './ReviewSections';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { dateInZone } from '../../group/events';
import { ReviewLineRow } from './ReviewLineRow';
import { addPhotos, removePhoto, retakePhoto } from '../../features/scan/stitch/photos';
import { appliedOf, photosInMemory } from '../../features/scan/results';
import type { useScanSession } from '../../features/scan/session';
import { CompareEntry } from './CompareEntry';
import { PhotosPanel } from './PhotosPanel';
import { compareOffered, marksOf, maxPhotosOn, photosOffered } from './scan-flow';
import type { usePhotoThumbs } from './usePhotoThumbs';
import { issueText, reviewProblem, TotalSection, Warnings, type TotalFix } from './ReviewTotal';
import { ExpenseSection } from './ReviewExpense';
import { SaveArea } from './ReviewSave';
import {
  peekOf,
  useReviewMarks,
  type ReviewCompareActions,
  type ReviewMarkControls,
} from './useReviewMarks';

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

/** The scan session as the screen holds it (features/scan/session.ts). */
export type ScanFlowState = ReturnType<typeof useScanSession>;

interface ReviewViewProps {
  ctx: ExpenseScreenContext;
  flow: ScanFlowState;
  /** The review being edited: the snapshot's, known not to be null. */
  state: ReviewState;
  /** The pictures of the receipt in memory: the peek, the viewer, and the keep choices. */
  pictures: ReviewPictures | null;
  thumbs: ReturnType<typeof usePhotoThumbs>;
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
export function ReviewView({ ctx, flow, state, pictures, thumbs }: ReviewViewProps) {
  const { session, snapshot } = flow;
  const onChange = session.edit;
  const { photo } = snapshot;
  const marks = marksOf(appliedOf(snapshot.compare), state);
  const compare = session.compareActions();
  const r = t.scan.review;
  const navigate = useNavigate();
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [fixNote, setFixNote] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [askSave, setAskSave] = useState(false);

  const baseCurrency = ctx.currency;
  const { currency } = state;
  const groupMemberIds = useMemo(() => Object.keys(ctx.state.members), [ctx.state.members]);
  const members = useMemo(() => selectableMembers(ctx.state), [ctx.state]);
  const categoryHistory = useCategoryHistory(ctx.state);
  const evaluation = useMemo(
    () => evaluateReview(state, { groupMemberIds }),
    [state, groupMemberIds],
  );
  const { computed } = evaluation;
  const today = dateInZone(ctx.timeZone);
  const rate = useDraftRate({ date: state.date, currency, baseCurrency, manual });
  const rateReady = rate.status === 'ready' ? rate : null;
  const rateBlocked = rateBlocks(currency, baseCurrency, rateReady, computed);
  const controls = useReviewMarks({
    marks,
    compare,
    currency,
    strips: pictures?.strips,
    rowPosition: pictures?.rowPosition,
    lines: state.lines,
  });

  // The public demo group keeps no pictures (D36): nothing to upload, the reason is shown.
  const demo = useIsDemoGroup();
  const originals = demo ? [] : (pictures?.originals ?? (photo === null ? [] : [photo]));
  const savePictures = demo ? null : (pictures?.save ?? null);
  const hasStrips = (savePictures?.strips ?? []).some((x) => x !== null);
  const keep = keepSummary(state, savePictures, originals.length);

  const set = (change: Partial<ReviewState>) => onChange((s) => ({ ...s, ...change }));

  const changeCurrency = (code: string) => {
    if (code === currency) return;
    setManual('');
    setManualOpen(false);
    set({ currency: code });
  };

  const fix = (kind: TotalFix) => {
    onChange((s) => applyTotalFix(s, evaluation, kind));
    setFixNote(kind === 'adjustment_line' ? r.fixAdded : r.fixApplied);
  };

  const unresolved = marks !== null && marks.unresolved.length > 0;
  const stop = saveStop(evaluation.ready, rateBlocked, unresolved);

  async function save(event: FormEvent | null, forced = false) {
    event?.preventDefault();
    setAttempted(true);
    setFailed(false);
    const why = forced && stop === 'marks' ? null : stop;
    if (why === 'fields') {
      focusFirstProblem(evaluation);
      return;
    }
    if (why === 'rate') {
      focusRate();
      return;
    }
    setAskSave(why === 'marks');
    if (why === 'marks') return;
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
      if (error instanceof ScanSaveError && error.reason === 'rate') focusRate();
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="scan-title" className="scan">
      <PageHeader
        title={r.heading}
        titleId="scan-title"
        titleFocusable
        backTo="/group/add"
        backLabel={t.common.back}
      />

      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        <ReviewIntro
          state={state}
          flow={flow}
          marks={marks}
          compare={compare}
          onNextMark={controls.nextMark}
          pictures={pictures}
          thumbs={thumbs}
        />

        <div className="field">
          <CurrencyPicker
            id={IDS.currency}
            label={t.common.currency}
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

        <ItemsSection
          state={state}
          evaluation={evaluation}
          groupMemberIds={groupMemberIds}
          marks={marks}
          controls={controls}
          strips={pictures?.strips}
          onChange={onChange}
        />

        {/* Sticky while the lines scroll. The total check below has the same words for readers. */}
        <TotalsBar check={evaluation.check} currency={currency} />

        {controls.totalsMark}
        <ExtrasSection
          ctx={ctx}
          state={state}
          evaluation={evaluation}
          members={members}
          onChange={onChange}
          set={set}
        />

        <TotalSection
          state={state}
          evaluation={evaluation}
          totalId={IDS.total}
          problem={reviewProblem(evaluation)}
          fixNote={fixNote}
          onTotal={(total) => {
            setFixNote(null);
            set({ total });
          }}
          onFix={fix}
        />

        <ExpenseSection
          ctx={ctx}
          state={state}
          evaluation={evaluation}
          attempted={attempted}
          ids={IDS}
          groupMemberIds={groupMemberIds}
          members={members}
          categoryHistory={categoryHistory}
          onChange={onChange}
          set={set}
        >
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
        </ExpenseSection>

        <SaveArea
          attempted={attempted}
          ready={evaluation.ready}
          failed={failed}
          rateBlocked={rateBlocked}
          busy={busy}
          ask={askSave && unresolved ? marks : null}
          onFixLink={() => focusFirstProblem(evaluation)}
          onSaveAnyway={() => void save(null, true)}
          onKeepChecking={() => {
            setAskSave(false);
            controls.nextMark();
          }}
          onStartOver={session.startOver}
        />
      </form>
    </section>
  );
}

/** Why a save stops before it starts: a field, the rate, or marks still open. Null: it goes. */
function saveStop(
  ready: boolean,
  rateBlocked: boolean,
  unresolved: boolean,
): 'fields' | 'rate' | 'marks' | null {
  if (!ready) return 'fields';
  if (rateBlocked) return 'rate';
  // Lines that the readers still disagree on are allowed, but the member is asked once.
  return unresolved ? 'marks' : null;
}

function focusRate() {
  document.getElementById(`${IDS.rate}-own`)?.focus();
}

/** Focuses the first field with a problem: the lines come first, then the rest of the form. */
function focusFirstProblem(evaluation: ReviewEvaluation) {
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

interface ReviewIntroProps {
  state: ReviewState;
  flow: ScanFlowState;
  marks: ReviewMarks | null;
  compare: ReviewCompareActions | undefined;
  onNextMark: () => void;
  pictures: ReviewPictures | null;
  thumbs: ReturnType<typeof usePhotoThumbs>;
}

/** The top of the review: how the receipt was read, the photos, and what to check first. */
function ReviewIntro({
  state,
  flow,
  marks,
  compare,
  onNextMark,
  pictures,
  thumbs,
}: ReviewIntroProps) {
  const r = t.scan.review;
  const { session, snapshot, reader } = flow;
  const { hosted, serverMax } = reader;
  const { list } = snapshot;
  const showPhotos = photosOffered(state, serverMax, list, snapshot.pieces);
  const photosGone =
    (state.merge !== null || state.serverPhotos > 1) &&
    !showPhotos &&
    state.merge?.pieces === undefined;
  return (
    <>
      <p>{introText(state)}</p>
      {state.scanned ? (
        <p className="field__hint" data-testid="scan-path">
          {pathText(state, hosted)}
        </p>
      ) : null}
      {state.source === 'server' && state.serverPhotos > 1 ? (
        <h2 className="card__title" data-testid="scan-server-photos">
          {t.scan.stitch.serverPhotos(state.serverPhotos)}
        </h2>
      ) : null}
      {marks !== null && compare !== undefined ? (
        <CompareSummary marks={marks} onNext={onNextMark} onCompareAll={compare.onCompareAll} />
      ) : null}
      {state.merge !== null ? (
        <MergeSummary
          merge={state.merge}
          items={state.lines.filter((l) => l.kind === 'item').length}
        />
      ) : (
        <ReaderNotes notes={state.readerNotes} />
      )}
      {showPhotos ? <ReviewPhotos state={state} flow={flow} thumbs={thumbs} /> : null}
      {pictures?.viewer == null ? null : <ViewerEntry state={state} viewer={pictures.viewer} />}
      {compareOffered(state, reader.limits !== null) ? (
        <CompareEntry
          toward={state.source === 'device' ? 'server' : 'device'}
          hasPhotos={photosInMemory(list.photos, snapshot.photo).length > 0}
          ready={false}
          onStart={session.startCompare}
          onPick={session.compareWithPhotos}
        />
      ) : null}
      {photosGone ? (
        <p className="field__hint" data-testid="scan-photos-gone">
          {t.scan.stitch.gone}
        </p>
      ) : null}
      <DeviceCheck state={state} />
      {state.source === 'device' && state.suggestServer && flow.canTryServer ? (
        <div className="stack" data-testid="scan-server-offer">
          <Notice>{r.serverOffer}</Notice>
          <button
            type="button"
            className="button button--secondary button--block"
            onClick={session.tryServer}
          >
            {r.tryServer}
          </button>
          <p className="field__hint" data-testid="scan-try-server-hint">
            {hosted ? r.tryServerHintHosted : r.tryServerHint}
          </p>
        </div>
      ) : null}
      {snapshot.restored ? <Notice role="status">{r.restored}</Notice> : null}
      <Warnings items={state.warnings} place="general" currency={state.currency} />
    </>
  );
}

/** The photos of the review: add, retake, remove. A change reads the receipt again, on its path. */
function ReviewPhotos({
  state,
  flow,
  thumbs,
}: {
  state: ReviewState;
  flow: ScanFlowState;
  thumbs: ReturnType<typeof usePhotoThumbs>;
}) {
  const { session, snapshot, reader } = flow;
  const { list } = snapshot;
  const toServer = state.source === 'server';
  const max = maxPhotosOn(state.source, reader.serverMax);
  const change = toServer ? session.send : session.stitch;
  return (
    <PhotosPanel
      photos={list.photos}
      thumbs={thumbs}
      max={max}
      edited={snapshot.edited}
      notice={snapshot.notice}
      {...(toServer ? { server: { hosted: reader.hosted } } : {})}
      onAdd={(files) => {
        const { list: next, dropped } = addPhotos(list, files, max);
        if (next.photos.length > list.photos.length) change(next, dropped);
      }}
      onRetake={(id, file) => change(retakePhoto(list, id, file))}
      onRemove={(id) => {
        const next = removePhoto(list, id);
        if (next.photos.length === 0) session.startOver();
        else change(next);
      }}
    />
  );
}

function introText(state: ReviewState): string {
  const r = t.scan.review;
  if (state.source === 'device') return r.introDevice;
  return state.scanned ? r.introScan : r.introHand;
}

function pathText(state: ReviewState, hosted: boolean): string {
  const r = t.scan.review;
  if (state.source === 'device') return r.pathDevice;
  return hosted ? r.pathServerHosted : r.pathServer;
}

/** The lines the viewer marks on the photos: the lines with a place on a picture. */
function viewerLinesOf(lines: readonly ReviewLine[]): ViewerLine[] {
  return lines.flatMap((l) =>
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
}

/** "See the photos" and the viewer. A tap on a line closes it and focuses the line's name. */
function ViewerEntry({
  state,
  viewer,
}: {
  state: ReviewState;
  viewer: NonNullable<ReviewPictures['viewer']>;
}) {
  const [open, setOpen] = useState(false);
  const [lineFocus, setLineFocus] = useState<string | null>(null);

  useEffect(() => {
    if (lineFocus === null || open) return;
    const el = document.getElementById(`scan-line-${lineFocus}-name`);
    el?.focus();
    el?.scrollIntoView?.({ block: 'center' });
    setLineFocus(null);
  }, [lineFocus, open]);

  return (
    <>
      <button
        type="button"
        className="button button--secondary receipt-viewer-open"
        data-testid="scan-viewer-open"
        onClick={() => setOpen(true)}
      >
        {viewer.kind === 'server' ? t.pictures.viewer.openSent : t.pictures.viewer.open}
      </button>
      {open ? (
        <ReceiptViewer
          photos={viewer.photos}
          placements={viewer.placements}
          lines={viewerLinesOf(state.lines)}
          kind={viewer.kind}
          onLine={(key) => {
            setOpen(false);
            setLineFocus(key);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

interface ItemsSectionProps {
  state: ReviewState;
  evaluation: ReviewEvaluation;
  groupMemberIds: readonly string[];
  marks: ReviewMarks | null;
  controls: ReviewMarkControls;
  strips: readonly (PeekPicture | null)[] | undefined;
  onChange: (update: (previous: ReviewState) => ReviewState) => void;
}

/** The lines of the receipt, with the marks of a compare between them. */
function ItemsSection({
  state,
  evaluation,
  groupMemberIds,
  marks,
  controls,
  strips,
  onChange,
}: ItemsSectionProps) {
  const r = t.scan.review;
  const { currency } = state;
  // Quantity and coupon of a line: shut until the person opens them, unless they hold a value.
  const [detailChoice, setDetailChoice] = useState<Readonly<Record<string, boolean>>>({});
  const duplicateKeys = useDuplicateKeys(state);
  const reviewCtx = useMemo(() => ({ groupMemberIds }), [groupMemberIds]);
  const codes = taxCodesOf(state);
  const ghosts = (key: string) =>
    (marks?.ghosts[key] ?? []).map((g) => (
      <li
        key={`ghost-${g.row.id}`}
        className="scan-line scan-line--ghost"
        data-testid="compare-ghost-row"
      >
        {controls.renderMark(g)}
      </li>
    ));
  return (
    <section className="card scan-card" aria-labelledby="scan-items-title">
      <h2 id="scan-items-title" className="card__title">
        {t.common.items}
      </h2>
      <p className="field__hint">{r.linesCurrency(currency)}</p>
      <DuplicateRuns state={state} ctx={reviewCtx} onChange={onChange} />
      <ul className="scan-lines">
        {ghosts('')}
        {state.lines.map((line, i) => {
          const issue = evaluation.lineIssues[line.key];
          return (
            <Fragment key={line.key}>
              <ReviewLineRow
                line={line}
                n={i + 1}
                issue={issue}
                codes={codes}
                currency={currency}
                source={state.source}
                duplicate={duplicateKeys.has(line.key)}
                detailChoice={detailChoice[line.key]}
                mark={controls.markOf(line)}
                peek={peekOf(strips, line.position)}
                addLineId={IDS.addLine}
                priceError={issueText(issue?.price, 'price', currency)}
                renderMark={controls.renderMark}
                onChange={onChange}
                onDetails={(open) => setDetailChoice((c) => ({ ...c, [line.key]: open }))}
                onKeepOpen={() =>
                  setDetailChoice((c) => (c[line.key] === true ? c : { ...c, [line.key]: true }))
                }
              />
              {ghosts(line.key)}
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
  );
}

interface ExtrasSectionProps {
  ctx: ExpenseScreenContext;
  state: ReviewState;
  evaluation: ReviewEvaluation;
  members: MemberOption[];
  onChange: (update: (previous: ReviewState) => ReviewState) => void;
  set: (change: Partial<ReviewState>) => void;
}

/** Tax, service and tip of the receipt. */
function ExtrasSection({ ctx, state, evaluation, members, onChange, set }: ExtrasSectionProps) {
  const r = t.scan.review;
  const { currency } = state;
  // Null until the person opens or closes the tax table. Then it opens by itself when a check fails.
  const [taxOpen, setTaxOpen] = useState<boolean | null>(null);
  const taxRowWarnings = evaluation.taxWarnings.filter((w) => w.code.startsWith('tax_'));
  const taxHasIssue = taxRowWarnings.length > 0 || Object.keys(evaluation.groupIssues).length > 0;
  const money = (key: 'tax' | 'service' | 'tip', label: string) => (
    <>
      <MoneyField
        id={IDS[key]}
        label={label}
        unit={currency}
        value={state[key]}
        onChange={(value) => set({ [key]: value })}
        error={issueText(evaluation.fieldIssues[key], 'field', currency)}
      />
      <Warnings items={state.warnings} place={key} currency={currency} />
    </>
  );
  return (
    <section className="card scan-card" aria-labelledby="scan-extras-title">
      <h2 id="scan-extras-title" className="card__title">
        {r.sectionExtras}
      </h2>
      {money('tax', t.common.tax)}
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
      {money('service', t.common.serviceCharge)}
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
      {money('tip', t.common.tip)}
    </section>
  );
}
