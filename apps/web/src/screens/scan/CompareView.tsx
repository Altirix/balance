import { useMemo, useState } from 'react';
import {
  choiceOf,
  checkScanDraft,
  type CompareRow,
  type CompareSide,
  type DraftChecks,
  type MergeChoices,
  type RowChoice,
} from '@balance/receipt-reader';
import { PageHeader } from '../../components/PageHeader';
import { chooseAll, mergedDraft, type CompareSession } from '../../features/scan/compare';
import { formatAmount } from '../../components/money';
import { t } from '../../i18n';
import { ReadingText, TotalsTable } from './CompareParts';
import { Notice } from '../../components/Notice';
import { Panel } from '../../components/Panel';
import { focusTitle } from './scan-screen';
import { SheetActions } from '../../components/SheetActions';
import { CheckMark } from '../../components/CheckMark';

const v = t.scan.compare.view;
const SIDES = [
  { side: 'a', who: t.common.onDeviceOcr, testId: 'compare-head-device' },
  { side: 'b', who: t.common.externalLlm, testId: 'compare-head-server' },
] as const;
const sideName = (side: CompareSide) =>
  side === 'a' ? t.scan.compare.deviceLower : t.scan.compare.serverLower;

/** The header of one reading: which reader, its lines, its sums, and whether it balances. */
function SideHeader(props: { who: string; checks: DraftChecks; currency: string; testId: string }) {
  const { checks, currency, testId } = props;
  const money = (n: number) => formatAmount(n, currency);
  const state = checks.balanced ? 'ok' : checks.total === 'no_total' ? 'idle' : 'bad';
  let text: string = v.notBalancedOther;
  if (checks.balanced) text = v.balanced;
  else if (checks.total === 'mismatch' && checks.difference !== null) {
    text = v.notBalanced(money(Math.abs(checks.difference)));
  } else if (checks.total === 'no_total') text = v.noPrinted;
  else if (checks.total === 'unreadable') text = v.unreadable;
  return (
    <Panel
      as="section"
      look="tight"
      className="compare-side"
      aria-labelledby={`${testId}-title`}
      data-testid={testId}
    >
      <h2 id={`${testId}-title`} className="compare-side__title">
        {props.who}
      </h2>
      <p className="field__hint">{props.who}</p>
      <p>{v.lines(checks.lineCount)}</p>
      <p>{v.linesTotal(money(checks.linesTotal))}</p>
      <p>
        {checks.printedTotal === null ? v.noPrinted : v.printedTotal(money(checks.printedTotal))}
      </p>
      <p className="compare-state" data-state={state} data-testid={`${testId}-state`}>
        <CheckMark state={state}>{text}</CheckMark>
      </p>
    </Panel>
  );
}

type Block =
  | { kind: 'agree'; key: string; rows: CompareRow[] }
  | { kind: 'row'; key: string; row: CompareRow; n: number };

/** A run of lines that agree is one block, each difference is its own. */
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
export function CompareView({
  session,
  notes,
  onUse,
  onBack,
}: {
  session: CompareSession;
  /** Notes about the second reading (photos left out, photos made smaller). */
  notes: readonly string[];
  /** `totalsChosen`: the member chose for the totals block. */
  onUse: (choices: MergeChoices, totalsChosen: boolean) => void;
  onBack: () => void;
}) {
  const { result } = session;
  const currency = session.device.draft.currency;
  const [choices, setChoices] = useState<MergeChoices>(session.choices);
  const [totalsChosen, setTotalsChosen] = useState(session.settled.includes('totals'));
  const [open, setOpen] = useState<Readonly<Record<string, boolean>>>({});
  const blocks = useMemo(() => blocksOf(result.rows), [result.rows]);
  const merged = useMemo(() => mergedDraft(session, choices), [session, choices]);
  const check = useMemo(() => (merged === null ? null : checkScanDraft(merged)), [merged]);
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

  return (
    <section aria-labelledby="scan-title" className="stack compare-view" data-testid="compare-view">
      <PageHeader
        title={v.title}
        titleId="scan-title"
        titleRef={focusTitle}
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
        {SIDES.map(({ side, who, testId }) => (
          <SideHeader
            key={side}
            who={who}
            checks={result.checks[side]}
            currency={currency}
            testId={testId}
          />
        ))}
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

      <ul className="compare-rows" aria-label={v.readers}>
        {blocks.map((block) =>
          block.kind === 'agree' ? (
            <AgreeBlock
              key={block.key}
              block={block}
              currency={currency}
              expanded={open[block.key] === true}
              onToggle={() => setOpen((o) => ({ ...o, [block.key]: o[block.key] !== true }))}
            />
          ) : (
            <RowBlock
              key={block.key}
              row={block.row}
              n={block.n}
              currency={currency}
              choice={choiceOf(choices, block.row.id)}
              onChoice={(choice) =>
                setChoices((c) => ({ ...c, rows: { ...c.rows, [block.row.id]: choice } }))
              }
            />
          ),
        )}
      </ul>

      <Panel
        as="fieldset"
        look="tight"
        plain
        className="compare-totals-choice"
        data-testid="compare-totals"
      >
        <legend>{t.common.totalsAndTaxTable}</legend>
        {result.totals.differs ? (
          <>
            <p>
              <CheckMark state="warn">{v.totalsDiffer}</CheckMark>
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
      </Panel>

      <div className="form-actions" data-testid="compare-footer">
        <p role="status" aria-live="polite" className="text-meta form-actions__summary">
          {check === null || check.computedTotal === null
            ? v.footerNone
            : footerText(check, check.computedTotal, currency)}
        </p>
        <SheetActions
          primary={{
            label: v.use,
            disabled: merged === null,
            // Lines edited by hand stay as they are: nothing is lost, so nothing is asked.
            onClick: () => {
              if (merged !== null) onUse(choices, totalsChosen);
            },
          }}
          secondary={{ label: t.common.back, onClick: onBack }}
        />
      </div>
    </section>
  );
}

function footerText(check: DraftChecks, total: number, currency: string) {
  const money = (n: number) => formatAmount(n, currency);
  const sum =
    check.printedTotal === null
      ? v.footerNoPrinted(money(total))
      : v.footer(money(total), money(check.printedTotal));
  if (check.difference === null) return <>{sum} </>;
  return (
    <>
      {sum}{' '}
      {check.difference === 0 ? v.footerMatch : v.footerOff(money(Math.abs(check.difference)))}
    </>
  );
}

function AgreeBlock(props: {
  block: { key: string; rows: CompareRow[] };
  currency: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { block, expanded } = props;
  const listId = `compare-agree-${block.key}`;
  return (
    <li className="compare-agree" data-testid="compare-agree">
      <button
        type="button"
        className="compare-agree__toggle"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={props.onToggle}
      >
        <span aria-hidden="true">{expanded ? '▴' : '▾'}</span>{' '}
        {expanded ? v.agreeHide(block.rows.length) : v.agree(block.rows.length)}
      </button>
      <ul id={listId} className="compare-agree__list" hidden={!expanded}>
        {block.rows.map((row) => (
          <li key={row.id} className="compare-agree__line">
            <ReadingText item={row.a!} fields={[]} currency={props.currency} />
          </li>
        ))}
      </ul>
    </li>
  );
}

/** A line that differs: both readings and a radio for each choice. */
function RowBlock(props: {
  row: CompareRow;
  n: number;
  currency: string;
  choice: RowChoice;
  onChoice: (choice: RowChoice) => void;
}) {
  const { row, choice } = props;
  const name = ((row.a ?? row.b)?.name.trim() ?? '') || t.common.unnamedLine;
  const one = row.kind === 'only_a' ? 'a' : row.kind === 'only_b' ? 'b' : null;
  // What the radio says now: a side, or `drop` for a line that is left out.
  const shown = choice === 'drop' || one === null || choice === one ? choice : 'drop';
  const label = one === 'a' ? v.onlyDevice : one === 'b' ? v.onlyServer : t.common.readersDiffer;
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
    <li className="compare-row" data-kind={row.kind} data-testid="compare-row">
      <fieldset className="compare-row__fieldset">
        <legend className="compare-row__legend">
          <span className="compare-row__flag">
            <CheckMark state="warn" /> {label}
          </span>{' '}
          {v.rowLegend(props.n, name)}
        </legend>
        <div className="compare-row__sides">
          {SIDES.map(({ side, who }) => {
            const item = row[side];
            return (
              <p key={side} className="compare-row__side">
                <span className="compare-row__who">{who}</span>
                {item === null ? (
                  <span className="compare-row__missing">
                    {t.scan.compare.notFound(sideName(side))}
                  </span>
                ) : (
                  <ReadingText item={item} fields={row.fields} currency={props.currency} />
                )}
              </p>
            );
          })}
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
                onChange={() => props.onChoice(o.value)}
              />
              <span>{o.text}</span>
            </label>
          ))}
        </div>
      </fieldset>
    </li>
  );
}
