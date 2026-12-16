import { useMemo, useState } from 'react';
import {
  choiceOf,
  checkScanDraft,
  type CompareRow,
  type CompareSide,
  type DraftChecks,
  type MergeChoices,
  type RowChoice,
} from '@balance/core';
import { PageHeader } from '../../components/PageHeader';
import { chooseAll, mergedDraft, type CompareSession } from '../../features/scan/compare';
import { formatAmount } from '../../features/expenses/format';
import { t } from '../../i18n';
import { Notice } from '../expenses/fields';
import { ReadingText, TotalsTable } from './CompareParts';

interface CompareViewProps {
  session: CompareSession;
  /** True when the member edited the lines: using the result replaces them, after a yes. */
  edited: boolean;
  /** Notes about the second reading (photos left out, photos made smaller). */
  notes: readonly string[];
  /** Commits the choices. `totalsChosen` is true when the member chose for the totals block. */
  onUse: (choices: MergeChoices, totalsChosen: boolean) => void;
  onBack: () => void;
}

type SideState = 'ok' | 'idle' | 'bad';

const STATE_ICON: Record<SideState, string> = { ok: '✓', idle: '•', bad: '!' };

/** Balanced, no printed total yet, or not balanced. */
function sideState(checks: DraftChecks): SideState {
  if (checks.balanced) return 'ok';
  return checks.total === 'no_total' ? 'idle' : 'bad';
}

/** Whether the reading balances, in words. */
function sideStateText(checks: DraftChecks, currency: string): string {
  const v = t.scan.compare.view;
  if (checks.balanced) return v.balanced;
  if (checks.total === 'mismatch' && checks.difference !== null) {
    return v.notBalanced(formatAmount(Math.abs(checks.difference), currency));
  }
  if (checks.total === 'no_total') return v.noPrinted;
  return checks.total === 'unreadable' ? v.unreadable : v.notBalancedOther;
}

/** The header of one reading: which reader, its lines, its sums, and whether it balances. */
function SideHeader({
  title,
  reader,
  checks,
  currency,
  testId,
}: {
  title: string;
  reader: string;
  checks: DraftChecks;
  currency: string;
  testId: string;
}) {
  const v = t.scan.compare.view;
  const state = sideState(checks);
  return (
    <section className="compare-side" aria-labelledby={`${testId}-title`} data-testid={testId}>
      <h2 id={`${testId}-title`} className="compare-side__title">
        {title}
      </h2>
      <p className="compare-side__reader">{reader}</p>
      <p>{v.lines(checks.lineCount)}</p>
      <p>{v.linesTotal(formatAmount(checks.linesTotal, currency))}</p>
      <p>
        {checks.printedTotal === null
          ? v.noPrinted
          : v.printedTotal(formatAmount(checks.printedTotal, currency))}
      </p>
      <p className="compare-state" data-state={state} data-testid={`${testId}-state`}>
        <span aria-hidden="true">{STATE_ICON[state]}</span> {sideStateText(checks, currency)}
      </p>
    </section>
  );
}

/** What the radio of a row says now: a side, or `drop` for a line that is left out. */
function shownChoice(row: CompareRow, choice: RowChoice): CompareSide | 'drop' {
  if (choice === 'drop') return 'drop';
  if (row.kind === 'only_a') return choice === 'a' ? 'a' : 'drop';
  if (row.kind === 'only_b') return choice === 'b' ? 'b' : 'drop';
  return choice;
}

type Block =
  | { kind: 'agree'; key: string; rows: CompareRow[] }
  | { kind: 'row'; key: string; row: CompareRow; n: number };

/** The rows in blocks: a run of lines that agree is one block, each difference is its own. */
function blocksOf(rows: readonly CompareRow[]): Block[] {
  const out: Block[] = [];
  rows.forEach((row, i) => {
    const last = out[out.length - 1];
    if (row.kind === 'equal') {
      if (last?.kind === 'agree') last.rows.push(row);
      else out.push({ kind: 'agree', key: row.id, rows: [row] });
    } else out.push({ kind: 'row', key: row.id, row, n: i + 1 });
  });
  return out;
}

/** The full side by side of the two readings, with a choice for each line that differs. */
export function CompareView({ session, edited, notes, onUse, onBack }: CompareViewProps) {
  const v = t.scan.compare.view;
  const { result } = session;
  const currency = session.device.draft.currency;
  const [choices, setChoices] = useState<MergeChoices>(session.choices);
  const [totalsChosen, setTotalsChosen] = useState(session.settled.includes('totals'));
  const [open, setOpen] = useState<Readonly<Record<string, boolean>>>({});
  const [confirming, setConfirming] = useState(false);
  const blocks = useMemo(() => blocksOf(result.rows), [result.rows]);
  const merged = useMemo(() => mergedDraft(session, choices), [session, choices]);
  const check = useMemo(() => (merged === null ? null : checkScanDraft(merged)), [merged]);

  const setRow = (id: string, choice: RowChoice) =>
    setChoices((c) => ({ ...c, rows: { ...c.rows, [id]: choice } }));
  const takeAll = (side: CompareSide) => {
    setChoices(chooseAll(result, side));
    setTotalsChosen(true);
  };
  const suggestion = {
    a: v.suggestA,
    b: v.suggestB,
    both: v.suggestBoth,
    neither: v.suggestNeither,
  }[result.suggestion];

  const use = () => {
    if (merged === null) return;
    if (edited && !confirming) {
      setConfirming(true);
      return;
    }
    onUse(choices, totalsChosen);
  };

  const sideName = (side: CompareSide) =>
    side === 'a' ? t.scan.compare.deviceLower : t.scan.compare.serverLower;

  return (
    <section aria-labelledby="scan-title" className="scan compare-view" data-testid="compare-view">
      <PageHeader
        title={v.title}
        titleId="scan-title"
        titleFocusable
        onBack={onBack}
        backLabel={v.back}
      />
      <p>{v.intro}</p>
      {notes.map((note) => (
        <Notice key={note} role="status">
          {note}
        </Notice>
      ))}
      <div className="compare-sides">
        <SideHeader
          title={t.common.onDeviceOcr}
          reader={t.common.onDeviceOcr}
          checks={result.checks.a}
          currency={currency}
          testId="compare-head-device"
        />
        <SideHeader
          title={t.common.externalLlm}
          reader={t.common.externalLlm}
          checks={result.checks.b}
          currency={currency}
          testId="compare-head-server"
        />
      </div>
      <p className="field__hint" data-testid="compare-suggestion">
        {suggestion}
      </p>
      <div className="button-row">
        <button type="button" className="button button--secondary" onClick={() => takeAll('a')}>
          {v.useAllDevice}
        </button>
        <button type="button" className="button button--secondary" onClick={() => takeAll('b')}>
          {v.useAllServer}
        </button>
      </div>

      <ul className="compare-rows" aria-label={t.scan.compare.view.readers}>
        {blocks.map((block) => {
          if (block.kind === 'agree') {
            const expanded = open[block.key] === true;
            const listId = `compare-agree-${block.key}`;
            return (
              <li key={block.key} className="compare-agree" data-testid="compare-agree">
                <button
                  type="button"
                  className="compare-agree__toggle"
                  aria-expanded={expanded}
                  aria-controls={listId}
                  onClick={() => setOpen((o) => ({ ...o, [block.key]: !expanded }))}
                >
                  <span aria-hidden="true">{expanded ? '▴' : '▾'}</span>{' '}
                  {expanded ? v.agreeHide(block.rows.length) : v.agree(block.rows.length)}
                </button>
                <ul id={listId} className="compare-agree__list" hidden={!expanded}>
                  {block.rows.map((row) => (
                    <li key={row.id} className="compare-agree__line">
                      <ReadingText item={row.a!} fields={[]} currency={currency} />
                    </li>
                  ))}
                </ul>
              </li>
            );
          }
          const { row, n } = block;
          const name = ((row.a ?? row.b)?.name.trim() ?? '') || t.common.unnamedLine;
          const shown = shownChoice(row, choiceOf(choices, row.id));
          const one = row.kind === 'only_a' ? 'a' : row.kind === 'only_b' ? 'b' : null;
          const label =
            row.kind === 'only_a'
              ? v.onlyDevice
              : row.kind === 'only_b'
                ? v.onlyServer
                : t.common.readersDiffer;
          const options: { value: RowChoice; text: string; name: string }[] =
            one === null
              ? [
                  { value: 'a', text: v.choiceDevice, name: v.useDevice },
                  { value: 'b', text: v.choiceServer, name: v.useServer },
                ]
              : [
                  { value: one, text: t.common.keep, name: v.keepLine(sideName(one)) },
                  { value: 'drop', text: v.choiceLeave, name: v.leaveLine },
                ];
          return (
            <li
              key={block.key}
              className="compare-row"
              data-kind={row.kind}
              data-testid="compare-row"
            >
              <fieldset className="compare-row__fieldset">
                <legend className="compare-row__legend">
                  <span className="compare-row__flag">
                    <span aria-hidden="true">{'!'}</span> {label}
                  </span>{' '}
                  {v.rowLegend(n, name)}
                </legend>
                <div className="compare-row__sides">
                  <p className="compare-row__side">
                    <span className="compare-row__who">{t.common.onDeviceOcr}</span>
                    {row.a === null ? (
                      <span className="compare-row__missing">
                        {t.scan.compare.notFound(sideName('a'))}
                      </span>
                    ) : (
                      <ReadingText item={row.a} fields={row.fields} currency={currency} />
                    )}
                  </p>
                  <p className="compare-row__side">
                    <span className="compare-row__who">{t.common.externalLlm}</span>
                    {row.b === null ? (
                      <span className="compare-row__missing">
                        {t.scan.compare.notFound(sideName('b'))}
                      </span>
                    ) : (
                      <ReadingText item={row.b} fields={row.fields} currency={currency} />
                    )}
                  </p>
                </div>
                <div className="compare-row__choices">
                  {options.map((o) => (
                    <label key={String(o.value)} className="compare-choice">
                      <input
                        type="radio"
                        name={`compare-${row.id}`}
                        value={o.value}
                        checked={shown === o.value}
                        aria-label={v.choiceName(name, o.name)}
                        onChange={() => setRow(row.id, o.value)}
                      />
                      <span>{o.text}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </li>
          );
        })}
      </ul>

      <fieldset className="compare-totals-choice" data-testid="compare-totals">
        <legend>{t.common.totalsAndTaxTable}</legend>
        {result.totals.differs ? (
          <>
            <p>
              <span aria-hidden="true">{'!'}</span> {v.totalsDiffer}
            </p>
            <TotalsTable
              device={session.device.draft}
              server={session.server.draft}
              fields={result.totals.fields}
            />
            <div className="compare-row__choices">
              {(['a', 'b'] as const).map((side) => (
                <label key={side} className="compare-choice">
                  <input
                    type="radio"
                    name="compare-totals"
                    value={side}
                    checked={choices.totals === side}
                    aria-label={side === 'a' ? v.totalsDevice : v.totalsServer}
                    onChange={() => {
                      setChoices((c) => ({ ...c, totals: side }));
                      setTotalsChosen(true);
                    }}
                  />
                  <span>{side === 'a' ? v.choiceDevice : v.choiceServer}</span>
                </label>
              ))}
            </div>
          </>
        ) : (
          <p>{v.totalsAgree}</p>
        )}
      </fieldset>

      <div className="compare-footer" data-testid="compare-footer">
        <p role="status" aria-live="polite" className="compare-footer__sum">
          {check === null ? (
            v.footerNone
          ) : check.computedTotal === null ? (
            v.footerNone
          ) : (
            <>
              {check.printedTotal === null
                ? v.footerNoPrinted(formatAmount(check.computedTotal, currency))
                : v.footer(
                    formatAmount(check.computedTotal, currency),
                    formatAmount(check.printedTotal, currency),
                  )}{' '}
              {check.difference === null
                ? null
                : check.difference === 0
                  ? v.footerMatch
                  : v.footerOff(formatAmount(Math.abs(check.difference), currency))}
            </>
          )}
        </p>
        {confirming ? (
          <div className="stack" data-testid="compare-confirm">
            <Notice role="alert">{v.editsWarning}</Notice>
            <button
              type="button"
              className="button button--block"
              onClick={() => onUse(choices, totalsChosen)}
            >
              {v.editsConfirm}
            </button>
            <button
              type="button"
              className="button button--secondary button--block"
              onClick={() => setConfirming(false)}
            >
              {t.common.keepMyEdits}
            </button>
          </div>
        ) : (
          <div className="button-row">
            <button type="button" className="button" disabled={merged === null} onClick={use}>
              {v.use}
            </button>
            <button type="button" className="button button--secondary" onClick={onBack}>
              {t.common.back}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
