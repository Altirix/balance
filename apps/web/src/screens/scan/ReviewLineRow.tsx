import type { ReactNode } from 'react';
import { MAX_ITEM_LABEL_LENGTH } from '@balance/schema';
import { SCAN_QUANTITY_TEXT_LENGTH } from '../../features/scan/constants';
import {
  deleteLine,
  editLine,
  nextTaxCode,
  type ReviewEvaluation,
  type ReviewLine,
  type ReviewSource,
  type ReviewState,
} from '../../features/scan/review';
import type { MarkInfo } from '../../features/scan/compare';
import { LinePeek, type PeekTarget } from '../receipt-pictures/LinePeek';
import { t } from '../../i18n';
import { lineWarningText } from './review-text';
import { MoneyField } from '../expenses/fields';
import { lineDetailsNeeded } from './review-lines';

/*
 * One line of the receipt in the review (`ReviewView`): name, price, tax chip, details and marks.
 */

const r = t.scan.review;

type LineIssue = ReviewEvaluation['lineIssues'][string];
type Update = (update: (previous: ReviewState) => ReviewState) => void;

export interface ReviewLineRowProps {
  line: ReviewLine;
  /** Place of the line in the list, from 1. */
  n: number;
  issue: LineIssue | undefined;
  /** The tax codes of the receipt: the chip shows when there are any. */
  codes: readonly string[];
  currency: string;
  source: ReviewSource;
  duplicate: boolean;
  /** The choice of the person for the details, or undefined when they never chose. */
  detailChoice: boolean | undefined;
  mark: MarkInfo | undefined;
  peek: PeekTarget | null;
  /** Where focus goes after the line is deleted. */
  addLineId: string;
  priceError: string | null;
  renderMark: (info: MarkInfo, position?: ReviewLine['position'] | null) => ReactNode;
  onChange: Update;
  onDetails: (open: boolean) => void;
  /** Typing in the details keeps them open, even when the value is cleared again. */
  onKeepOpen: () => void;
}

function lineName(line: ReviewLine): string {
  return line.name.trim() === '' ? t.common.unnamedLine : line.name.trim();
}

function lineLabel(line: ReviewLine, n: number): string {
  return line.kind === 'discount' ? r.discountLabel(n) : r.lineLabel(n);
}

function couponMessage(issue: LineIssue['coupon']): string | null {
  if (issue === undefined) return null;
  return issue === true ? r.couponTooBig : r.couponInvalid;
}

function markState(mark: MarkInfo | undefined): 'resolved' | 'open' | undefined {
  if (mark === undefined) return undefined;
  return mark.resolved ? 'resolved' : 'open';
}

export function ReviewLineRow(props: ReviewLineRowProps) {
  const { line, n, issue, codes, duplicate, detailChoice, mark, peek } = props;
  const base = `scan-line-${line.key}`;
  const isItem = line.kind === 'item';
  const showChip = isItem && (codes.length > 0 || line.taxCode !== '');
  const hasDetail = lineDetailsNeeded(line, issue);
  const hasProblem = issue?.quantity !== undefined || issue?.coupon !== undefined;
  const detailsOpen = hasProblem ? true : (detailChoice ?? hasDetail);
  const detailsId = `${base}-more`;
  return (
    <li
      className={peek === null ? 'scan-line' : 'scan-line line-peek-row'}
      data-kind={line.kind}
      data-mark={markState(mark)}
      data-duplicate={duplicate ? 'copy' : undefined}
    >
      {duplicate ? <span className="scan-line__duplicate">{r.duplicates.mark}</span> : null}
      <div className="scan-line__main">
        {peek === null ? null : <LinePeek target={peek} />}
        {isItem ? (
          <span className="sr-only">{lineLabel(line, n)}</span>
        ) : (
          <span className="scan-line__label">{lineLabel(line, n)}</span>
        )}
        <LineName
          line={line}
          base={base}
          invalid={issue?.name === true}
          onChange={props.onChange}
        />
        <div className="scan-line__price">
          <MoneyField
            id={`${base}-price`}
            label={t.common.price}
            hideLabel
            unit=""
            value={line.price}
            onChange={(price) => props.onChange((s) => editLine(s, line.key, { price }))}
            error={props.priceError}
            hint={line.kind === 'discount' ? r.discountHint : undefined}
          />
        </div>
        {showChip ? <TaxChip line={line} onChange={props.onChange} /> : null}
        {isItem ? (
          <DetailsToggle
            line={line}
            controls={detailsId}
            open={detailsOpen}
            filled={hasDetail}
            locked={hasProblem}
            onDetails={props.onDetails}
          />
        ) : null}
        <button
          type="button"
          className="button button--secondary scan-line__delete"
          aria-label={r.deleteLine(lineName(line))}
          onClick={() => {
            props.onChange((s) => deleteLine(s, line.key));
            document.getElementById(props.addLineId)?.focus();
          }}
        >
          {'×'}
        </button>
      </div>
      {mark === undefined ? null : props.renderMark(mark, line.position ?? null)}
      {issue?.name ? (
        <p id={`${base}-name-error`} className="field__error">
          {r.nameInvalid}
        </p>
      ) : null}
      {isItem ? (
        <LineDetails
          line={line}
          base={base}
          id={detailsId}
          open={detailsOpen}
          quantityInvalid={issue?.quantity === true}
          couponError={couponMessage(issue?.coupon)}
          onChange={props.onChange}
          onKeepOpen={props.onKeepOpen}
        />
      ) : null}
      {issue?.quantity ? (
        <p id={`${base}-qty-error`} className="field__error">
          {r.quantityInvalid}
        </p>
      ) : null}
      <LineWarnings line={line} source={props.source} currency={props.currency} />
    </li>
  );
}

/** Opens and shuts the quantity and coupon of an item. Locked open while one has a problem. */
function DetailsToggle({
  line,
  controls,
  open,
  filled,
  locked,
  onDetails,
}: {
  line: ReviewLine;
  controls: string;
  open: boolean;
  filled: boolean;
  locked: boolean;
  onDetails: (open: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="button button--secondary scan-line__more"
      data-filled={filled ? 'true' : undefined}
      aria-expanded={open}
      aria-controls={controls}
      aria-label={r.lineDetails(lineName(line))}
      disabled={locked}
      onClick={() => onDetails(!open)}
    >
      <span aria-hidden="true">{open ? '\u25B4' : '\u25BE'}</span>
    </button>
  );
}

function LineName({
  line,
  base,
  invalid,
  onChange,
}: {
  line: ReviewLine;
  base: string;
  invalid: boolean;
  onChange: Update;
}) {
  return (
    <div className="field scan-line__name">
      <label className="sr-only" htmlFor={`${base}-name`}>
        {t.common.itemName}
      </label>
      <input
        id={`${base}-name`}
        className="input"
        value={line.name}
        title={line.name === '' ? undefined : line.name}
        placeholder={t.common.itemName}
        maxLength={MAX_ITEM_LABEL_LENGTH}
        autoComplete="off"
        onChange={(e) => onChange((s) => editLine(s, line.key, { name: e.target.value }))}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={invalid ? `${base}-name-error` : undefined}
      />
    </div>
  );
}

function TaxChip({ line, onChange }: { line: ReviewLine; onChange: Update }) {
  const code = line.taxCode === '' ? null : line.taxCode;
  return (
    <button
      type="button"
      className="chip scan-chip"
      data-code={code ?? 'none'}
      aria-label={r.taxChipLabel(lineName(line), code)}
      title={r.taxChipTitle}
      onClick={() =>
        onChange((s) => editLine(s, line.key, { taxCode: nextTaxCode(s, line.taxCode) }))
      }
    >
      {code ?? '-'}
    </button>
  );
}

interface LineDetailsProps {
  line: ReviewLine;
  base: string;
  id: string;
  open: boolean;
  quantityInvalid: boolean;
  couponError: string | null;
  onChange: Update;
  onKeepOpen: () => void;
}

/** Quantity and coupon of an item line, folded until opened or holding a value. */
function LineDetails({
  line,
  base,
  id,
  open,
  quantityInvalid,
  couponError,
  onChange,
  onKeepOpen,
}: LineDetailsProps) {
  return (
    <div id={id} className="scan-line__meta" hidden={!open}>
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
            onKeepOpen();
            onChange((s) =>
              editLine(s, line.key, {
                quantity: e.target.value.replace(/\D/g, ''),
              }),
            );
          }}
          aria-invalid={quantityInvalid ? true : undefined}
          aria-describedby={quantityInvalid ? `${base}-qty-error` : undefined}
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
            onKeepOpen();
            onChange((s) => editLine(s, line.key, { coupon }));
          }}
          error={couponError}
        />
      </span>
    </div>
  );
}

function LineWarnings({
  line,
  source,
  currency,
}: {
  line: ReviewLine;
  source: ReviewSource;
  currency: string;
}) {
  if (line.warnings.length === 0) return null;
  return (
    <ul className="scan-warnings">
      {line.warnings.map((code) => (
        <li key={code} className="scan-warning">
          <span className="scan-warning__prefix">
            {source === 'device' ? t.scan.warningPrefixDevice : t.scan.warningPrefix}
          </span>{' '}
          {lineWarningText(code, currency)}
        </li>
      ))}
    </ul>
  );
}
