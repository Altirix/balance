import { formatAmount } from '../../features/expenses/format';
import { parseAmountText } from '../../features/expenses/money-input';
import { Card, Row, Rows } from '../../components/Card';
import type { CopyFacts } from '../../features/scan/duplicates';
import type { GhostLine, LineFlag, ReadValue, Reader } from '../../features/scan/flags';
import { t } from '../../i18n';
import '../../styles/scan-flags.css';

/** The colour of a flag: its reason, or for a line one reader found, which reader. */
export type FlagLook = 'total' | 'unsure' | 'twice' | 'differ' | 'llm' | 'ocr';

function lookOf(flag: LineFlag): FlagLook {
  if (flag.reason === 'only') return flag.reader === 'server' ? 'llm' : 'ocr';
  // A line in the wrong tax group makes the numbers not add up, like the total.
  return flag.reason === 'tax' ? 'total' : flag.reason;
}

/** The words of a flag: "Maybe £ 2.75?", "Hard to read", "Only the LLM found this". */
function flagText(flag: LineFlag, currency: string): string {
  const f = t.scan.scanned.flags;
  switch (flag.reason) {
    case 'total':
      return f.total(moneyText(flag.guess, currency));
    case 'unsure':
      return f.unsure;
    case 'twice':
      return f.twice;
    case 'differ':
      return f.differ;
    case 'only':
      return flag.reader === 'server' ? f.onlyServer : f.onlyDevice;
    case 'tax':
      return f.tax(flag.code);
  }
}

/** A price as the form holds it ("2.75"), in money form; as typed when it does not read. */
function moneyText(price: string, currency: string): string {
  const read = parseAmountText(price, currency, { allowNegative: true, allowZero: true });
  return read.ok ? formatAmount(read.amount, currency) : price;
}

/** The pills of a line's flags (board ScanItemsFlags, look C): a dot and the reason. */
export function FlagPills({ flags, currency }: { flags: readonly LineFlag[]; currency: string }) {
  if (flags.length === 0) return null;
  return (
    <span className="flag-pills">
      {flags.map((flag) => (
        <span key={flag.reason} className="flag-pill" data-look={lookOf(flag)}>
          <span className="flag-pill__dot" aria-hidden="true" />
          {flagText(flag, currency)}
        </span>
      ))}
    </span>
  );
}

/** A line only one reader found (board ScanItemsFlags): dashed, with its pill and Add. */
export function GhostRow({
  ghost,
  currency,
  onAdd,
}: {
  ghost: GhostLine;
  currency: string;
  onAdd: () => void;
}) {
  const s = t.scan.scanned;
  const flag: LineFlag = { reason: 'only', reader: ghost.reader, value: ghost.value };
  return (
    <li className="ghost-line" data-look={lookOf(flag)}>
      <span className="ghost-line__name">{ghost.value.name}</span>
      <span className="ghost-line__price">{moneyText(ghost.value.price, currency)}</span>
      <button
        type="button"
        className="flag-action"
        aria-label={s.addFound(ghost.value.name)}
        onClick={onAdd}
      >
        {s.add}
      </button>
      <FlagPills flags={[flag]} currency={currency} />
    </li>
  );
}

/**
 * What each reader found on a line (board ScanItemsReads): a row per reader with what it read,
 * and Use to put it on the line. Shown when the readers differ or only one found the line.
 */
export function ReadsCard({
  flags,
  currency,
  onUse,
}: {
  flags: readonly LineFlag[];
  currency: string;
  onUse: (value: ReadValue) => void;
}) {
  const s = t.scan.scanned;
  const reads = readsOfFlags(flags);
  if (reads === null) return null;
  return (
    <Card id="item-reads" title={s.reads}>
      <Rows>
        {(['device', 'server'] as const).map((reader) => {
          const value = reads[reader];
          const name = reader === 'device' ? s.readerDevice : s.readerServer;
          return (
            <li key={reader} className="read-row" data-look={reader === 'device' ? 'ocr' : 'llm'}>
              <span className="read-row__text">
                <span>{name}</span>
                <span className="read-row__value">
                  {value === null ? s.readNone : s.readValue(moneyText(value.price, currency))}
                </span>
              </span>
              {value === null ? null : (
                <button
                  type="button"
                  className="flag-action"
                  aria-label={s.useRead(name)}
                  onClick={() => onUse(value)}
                >
                  {s.useIt}
                </button>
              )}
            </li>
          );
        })}
      </Rows>
    </Card>
  );
}

/** What each reader read, from a line's `differ` or `only` flag; null when neither is there. */
function readsOfFlags(flags: readonly LineFlag[]): Record<Reader, ReadValue | null> | null {
  for (const flag of flags) {
    if (flag.reason === 'differ') return flag.reads;
    if (flag.reason === 'only') {
      return flag.reader === 'device'
        ? { device: flag.value, server: null }
        : { device: null, server: flag.value };
    }
  }
  return null;
}

/**
 * A line flagged "Read twice?" (a stretch of the receipt listed twice): what the list holds now,
 * without the copy, and on the receipt, then "Remove the copy" or "Keep both".
 */
export function TwiceCard(props: {
  facts: CopyFacts | null;
  currency: string;
  onRemove: () => void;
  onKeep: () => void;
}) {
  const s = t.scan.scanned.twice;
  const { facts, currency } = props;
  const figures = (items: number, total: number) => s.figures(items, formatAmount(total, currency));
  return (
    <Card id="item-twice" title={s.title}>
      <Rows>
        {facts === null ? null : (
          <>
            <Row label={s.now}>
              <span className="twice-row__value">
                {figures(facts.itemsBefore, facts.totalBefore)}
              </span>
            </Row>
            <Row label={s.without}>
              <span className="twice-row__value">
                {figures(facts.itemsAfter, facts.totalAfter)}
              </span>
            </Row>
            {facts.printedTotal === null ? null : (
              <Row label={s.printed}>
                <span className="twice-row__value">
                  {facts.printedItems === null
                    ? formatAmount(facts.printedTotal, currency)
                    : figures(facts.printedItems, facts.printedTotal)}
                </span>
              </Row>
            )}
          </>
        )}
        <li className="twice-row__actions">
          <button type="button" className="flag-action" onClick={props.onRemove}>
            {s.remove}
          </button>
          <button type="button" className="flag-action" onClick={props.onKeep}>
            {s.keep}
          </button>
        </li>
      </Rows>
    </Card>
  );
}
