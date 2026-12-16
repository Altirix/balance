import { t } from '../../i18n';
import { MAX_PHOTOS_PER_OWNER } from '../../features/attachments/constants';
import { formatAmount, formatDeduction } from '../../features/expenses/format';
import {
  addTaxGroup,
  canAddTaxGroup,
  deleteTaxGroup,
  editTaxGroup,
  type ReviewEvaluation,
  type ReviewState,
  type ReviewTotals,
} from '../../features/scan/review';
import type { KeepSummary } from '../../features/scan/save';
import { MoneyField, Notice, Switch } from '../expenses/fields';
import { groupIssueText } from './review-text';

/*
 * Sections of the review of a receipt (`ReviewView`) that only show the state and pass edits up.
 */

const r = t.scan.review;
const TAX_TABLE_ID = 'scan-tax-table';
const ADD_TAX_GROUP_ID = 'scan-add-tax-group';

/** What the on-device reader asks the member to check: its notes and the doubtful lines. */
export function DeviceCheck({ state }: { state: ReviewState }) {
  if (state.source !== 'device' || (state.checkLines.length === 0 && state.notes.length === 0)) {
    return null;
  }
  return (
    <section className="stack" aria-labelledby="scan-check-title" data-testid="scan-check">
      <h2 id="scan-check-title" className="card__title">
        {r.checkTitle}
      </h2>
      {state.notes.length > 0 ? (
        <ul className="scan-warnings">
          {state.notes.map((note) => (
            <li key={note} className="scan-warning">
              <span className="scan-warning__prefix">{t.scan.warningPrefixDevice}</span>{' '}
              {t.scan.deviceNotes[note]}
            </li>
          ))}
        </ul>
      ) : null}
      {state.checkLines.length > 0 ? (
        <>
          <p className="field__hint">{r.checkHint}</p>
          <ul className="scan-warnings">
            {state.checkLines.map((text, i) => (
              <li key={`${i}-${text}`} className="scan-warning">
                {text}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

interface TaxTableProps {
  state: ReviewState;
  evaluation: ReviewEvaluation;
  open: boolean;
  /** True when a tax check fails or a row has a problem. */
  hasIssue: boolean;
  onOpen: (open: boolean) => void;
  onChange: (update: (previous: ReviewState) => ReviewState) => void;
}

/** The tax table of the receipt (04 section 3.11): a row for each code, folded when all agree. */
export function TaxTable({ state, evaluation, open, hasIssue, onOpen, onChange }: TaxTableProps) {
  const { currency } = state;
  const { totals } = evaluation;
  return (
    <details
      className="scan-tax"
      data-testid="scan-tax"
      open={open}
      onToggle={(e) => onOpen(e.currentTarget.open)}
    >
      <summary className="scan-tax__summary">
        {r.taxTable}: {r.taxTableSummary(state.taxGroups.length, !hasIssue)}
      </summary>
      <div className="stack">
        <p className="field__hint">{r.taxTableHint}</p>
        {state.taxGroups.length > 0 ? (
          <ul className="scan-groups" id={TAX_TABLE_ID} aria-label={r.taxTable}>
            <li className="scan-group scan-group__head" aria-hidden="true">
              <span>{r.taxGroupCode}</span>
              <span>{r.taxGroupRate}</span>
              <span>{t.common.tax}</span>
              <span />
            </li>
            {state.taxGroups.map((g, n) => {
              const gi = evaluation.groupIssues[g.key];
              const row = totals?.groups.find((x) => x.code === g.code);
              const lineCount = state.lines.filter(
                (l) => g.code !== '' && l.taxCode === g.code,
              ).length;
              const gid = `scan-group-${g.key}`;
              return (
                <li key={g.key} className="scan-group">
                  <div className="scan-group__row">
                    <input
                      id={`${gid}-code`}
                      className="input scan-group__code"
                      value={g.code}
                      maxLength={4}
                      autoCapitalize="characters"
                      autoComplete="off"
                      aria-label={r.taxGroupCodeFor(n + 1)}
                      aria-invalid={gi?.code ? true : undefined}
                      onChange={(e) =>
                        onChange((s) => editTaxGroup(s, g.key, { code: e.target.value }))
                      }
                    />
                    <input
                      id={`${gid}-rate`}
                      className="input scan-group__rate"
                      inputMode="decimal"
                      value={g.rate}
                      maxLength={8}
                      autoComplete="off"
                      aria-label={r.taxGroupRateFor(n + 1)}
                      aria-invalid={gi?.rate ? true : undefined}
                      onChange={(e) =>
                        onChange((s) =>
                          editTaxGroup(s, g.key, {
                            rate: e.target.value.replace(/[^0-9.,]/g, ''),
                          }),
                        )
                      }
                    />
                    <MoneyField
                      id={`${gid}-tax`}
                      label={r.taxGroupTaxFor(n + 1)}
                      hideLabel
                      unit=""
                      value={g.tax}
                      onChange={(tax) => onChange((s) => editTaxGroup(s, g.key, { tax }))}
                      error={gi?.tax ? groupIssueText('tax', gi.tax, currency) : null}
                    />
                    <button
                      type="button"
                      className="button button--secondary scan-line__delete"
                      aria-label={r.deleteTaxGroup(g.code)}
                      onClick={() => {
                        onChange((s) => deleteTaxGroup(s, g.key));
                        document.getElementById(ADD_TAX_GROUP_ID)?.focus();
                      }}
                    >
                      {'×'}
                    </button>
                  </div>
                  {row !== undefined ? (
                    <p className="field__hint scan-group__net">
                      {r.taxGroupNet(formatAmount(row.net, currency), lineCount)}
                    </p>
                  ) : null}
                  {gi?.code ? (
                    <p className="field__error">{groupIssueText('code', undefined, currency)}</p>
                  ) : null}
                  {gi?.rate ? (
                    <p className="field__error">{groupIssueText('rate', undefined, currency)}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {totals !== null && totals.groups.length > 0 ? (
          <p className="field__hint" data-testid="scan-untyped-tax">
            {r.untypedTax(
              formatAmount(totals.tax - totals.groups.reduce((n, g) => n + g.tax, 0), currency),
            )}
          </p>
        ) : null}
        {canAddTaxGroup(state) ? (
          <div className="button-row">
            <button
              id={ADD_TAX_GROUP_ID}
              type="button"
              className="button button--secondary"
              onClick={() => onChange((s) => addTaxGroup(s))}
            >
              {r.addTaxGroup}
            </button>
          </div>
        ) : (
          <p className="field__hint">{r.maxTaxGroups}</p>
        )}
      </div>
    </details>
  );
}

/** The parts of the total, from the items to what is paid. */
export function TotalsList({ totals, currency }: { totals: ReviewTotals; currency: string }) {
  return (
    <ul className="scan-totals" aria-label={r.totalsHeading} data-testid="scan-totals">
      <li className="scan-totals__row">
        <span>{r.totalsItems(totals.itemCount)}</span>
        <span>{formatAmount(totals.items, currency)}</span>
      </li>
      {totals.coupons > 0 ? (
        <li className="scan-totals__row">
          <span>{r.totalsCoupons}</span>
          <span>{formatDeduction(totals.coupons, currency)}</span>
        </li>
      ) : null}
      {totals.discount > 0 ? (
        <li className="scan-totals__row">
          <span>{t.common.discount}</span>
          <span>{formatDeduction(totals.discount, currency)}</span>
        </li>
      ) : null}
      {totals.tax > 0 ? (
        <li className="scan-totals__row">
          <span>{totals.taxIncluded ? r.totalsTaxIncluded : r.totalsTaxOnTop}</span>
          <span>{formatAmount(totals.tax, currency)}</span>
        </li>
      ) : null}
      {totals.service > 0 ? (
        <li className="scan-totals__row">
          <span>{t.common.serviceCharge}</span>
          <span>{formatAmount(totals.service, currency)}</span>
        </li>
      ) : null}
      {totals.tip > 0 ? (
        <li className="scan-totals__row">
          <span>{t.common.tip}</span>
          <span>{formatAmount(totals.tip, currency)}</span>
        </li>
      ) : null}
      <li className="scan-totals__row scan-totals__row--total">
        <span>{r.totalsToPay}</span>
        <span>{formatAmount(totals.toPay, currency)}</span>
      </li>
    </ul>
  );
}

interface KeepChoicesProps {
  state: ReviewState;
  /** True when the device reading has processed pictures that can be kept. */
  hasStrips: boolean;
  keep: KeepSummary;
  /** Original photos in memory. */
  originals: number;
  onChange: (change: Partial<ReviewState>) => void;
}

/**
 * "Keep the photos with the expense": one choice for every way of reading. With processed
 * pictures of a device reading it keeps those (`keepPicture`, on by default), and when on it
 * offers the whole receipt and the original photos too. With none, it keeps the photos as taken
 * (`keepOriginals`, off by default): a server reading, one photo or several.
 */
export function KeepChoices({ state, hasStrips, keep, originals, onChange }: KeepChoicesProps) {
  if (!hasStrips && originals === 0) return null;
  const on = hasStrips ? state.keepPicture : state.keepOriginals;
  const toggle = (next: boolean) =>
    onChange(
      hasStrips
        ? { keepPicture: next, ...(next ? {} : { keepOriginals: false }) }
        : { keepOriginals: next },
    );
  return (
    <>
      <div className="stack" data-testid="scan-keep">
        <Switch
          label={r.keepPhoto}
          hint={hasStrips ? t.pictures.keep.pictureHint : r.keepPhotoHint}
          checked={on}
          onChange={toggle}
        />
        {hasStrips && state.keepPicture ? (
          <>
            <Switch
              label={t.pictures.keep.whole}
              hint={
                keep.cropped || state.keepWhole
                  ? t.pictures.keep.wholeHint
                  : t.pictures.keep.wholeNoTotals
              }
              checked={state.keepWhole}
              onChange={(keepWhole) => onChange({ keepWhole })}
            />
            {originals > 0 ? (
              <Switch
                label={t.pictures.keep.originals}
                hint={t.pictures.keep.originalsHint}
                checked={state.keepOriginals}
                onChange={(keepOriginals) => onChange({ keepOriginals })}
              />
            ) : null}
          </>
        ) : null}
      </div>
      {keep.fits && keep.strips > 0 && keep.keptStrips > keep.strips ? (
        <p className="field__hint" data-testid="scan-keep-joined">
          {t.pictures.keep.joined}
        </p>
      ) : null}
      {keep.fits && keep.strips > 0 && keep.needed > keep.strips ? (
        <div data-testid="scan-keep-partial">
          <Notice role="status">{t.pictures.keep.partial(keep.strips, keep.needed)}</Notice>
        </div>
      ) : null}
      {!keep.fits ? (
        <div data-testid="scan-keep-too-many">
          <Notice role="alert">
            {t.pictures.keep.tooMany(keep.strips + keep.originals, MAX_PHOTOS_PER_OWNER)}
          </Notice>
        </div>
      ) : null}
    </>
  );
}
