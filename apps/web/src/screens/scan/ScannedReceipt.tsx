import { Fragment, useRef, useState, type ReactNode } from 'react';
import type { LineFlag } from '../../features/scan/flags';
import { FlagPills } from './FlagPills';
import { MAX_RECEIPT_ITEMS } from '@balance/schema';
import { AddRow, Card } from '../../components/Card';
import { PageHeader } from '../../components/PageHeader';
import { amountToInputText, formatAmount } from '../../features/expenses/format';
import { addFee } from '../../features/expenses/item-extras';
import { parseAmountText } from '../../features/expenses/money-input';
import {
  lineAfterDelete,
  newItemLine,
  type ItemLineDraft,
  type ItemsDraft,
} from '../../features/expenses/split-draft';
import { scanPeople } from '../../features/scan/people';
import { t } from '../../i18n';
import { ItemSheet, saveOf } from '../expenses/ItemSheet';
import {
  AddExtra,
  ExtraRows,
  feeKey,
  type ExtraKey,
  type ExtraKind,
} from '../expenses/ItemsExtras';
import '../../styles/items-view.css';
import '../../styles/scanned.css';
import { focusTitle, useScanScreen } from './scan-screen';

interface ScannedReceiptProps {
  items: ItemsDraft;
  currency: string;
  /** What the items and charges add up to, or null while a line does not read. */
  receiptTotal: number | null;
  /** The printed total of the receipt, or null when none was read. */
  printedTotal: number | null;
  /** The Receipt card: how it was read, the photos, the compare, the keep switch. */
  receipt: ReactNode;
  /** What to check before using the items: notes of the readers, the total check. */
  checks?: ReactNode;
  /** The red total card, in the footer in place of its summary line (board ScanItemsFlags). */
  totalCheck?: ReactNode;
  /** The places of a line in its sheet (cut-outs, "Not a X"), and "Combine with…" rows. */
  placesOf: (line: ItemLineDraft) => ReactNode;
  combineOf: (line: ItemLineDraft) => ReactNode;
  /** Why each line needs a look, as pills under its name. */
  flagsOf: (line: ItemLineDraft) => readonly LineFlag[];
  /** The lines only one reader found, shown after the line `afterId` (null: at the top). */
  ghostsAfter: (afterId: string | null) => ReactNode;
  /** What each reader found on a line, in its sheet; null when they agree. */
  readsOf: (line: ItemLineDraft) => ReactNode;
  /** The item open in its sheet, or null; the photo viewer opens one too. */
  openId: string | null;
  /** A receipt typed by hand: the new item it opens on, to type in; its id is the first openId. */
  firstNew?: ItemLineDraft | null;
  onOpen: (id: string | null) => void;
  onClear: () => void;
  onUse: () => void;
  /** Wide windows: the column the open item shows in, and the item under the pointer. */
  desk?: {
    panel: HTMLElement | null;
    hoverId: string | null;
    onHover: (id: string | null) => void;
  };
}

/** "Items £x · receipt total £y" over "Use these items". */
function UseFooter(props: {
  items: number;
  printed: number | null;
  currency: string;
  totalCheck?: ReactNode;
  onUse: () => void;
}) {
  const s = t.scan.scanned;
  return (
    <div className="form-actions">
      {props.totalCheck ?? (
        <p role="status" className="form-actions__summary">
          {s.footer} <strong>{formatAmount(props.items, props.currency)}</strong>
          {props.printed === null ? null : (
            <>
              {' · '}
              {s.footerTotal} <strong>{formatAmount(props.printed, props.currency)}</strong>
            </>
          )}
        </p>
      )}
      <button type="button" className="button button--block" onClick={props.onUse}>
        {s.use}
      </button>
    </div>
  );
}

/**
 * What the scan found (board ScanItemsList): the Receipt card, the Items card with a row for
 * each item, the Charges card, and "Use these items" into the form's Items. A tap on an item
 * opens it in the item sheet. Who had what is chosen later, in the form.
 */
export function ScannedReceipt(props: ScannedReceiptProps) {
  const { items, currency } = props;
  const s = t.scan.scanned;
  const { members, meId, tones, back, onChange } = useScanItems();
  const { openId, onOpen: setOpenId } = props;
  const [extra, setExtra] = useState<ExtraKey | null>(null);
  const rowRef = useRef<HTMLElement | null>(null);
  const added = useNewItem(props, setOpenId, onChange);
  const open =
    added.draft !== null && added.draft.id === openId
      ? added.draft
      : (items.lines.find((l) => l.id === openId) ?? null);
  const atLimit = items.lines.length >= MAX_RECEIPT_ITEMS;

  const setLines = (lines: ItemLineDraft[]) => onChange({ ...items, lines });
  // Boards ScanItemsList/Clear: the card's figure is the whole, charges included, as in the footer.
  const sum =
    props.receiptTotal ?? items.lines.reduce((total, l) => total + (priceOf(l, currency) ?? 0), 0);

  return (
    <section aria-labelledby="scan-title" className="scanned">
      <PageHeader
        title={s.title}
        titleId="scan-title"
        titleRef={focusTitle}
        titleFocusable
        backLabel={t.common.back}
        onBack={back}
        action={<span className="items-view__count">{s.count(items.lines.length)}</span>}
      />
      {props.receipt}
      <Card
        id="scanned-items"
        title={s.items}
        action={<span className="scanned__sum">{formatAmount(sum, currency)}</span>}
      >
        <ul aria-labelledby="scanned-items" className="split-card__rows">
          {props.ghostsAfter(null)}
          <ItemRows
            lines={items.lines}
            currency={currency}
            openId={props.desk === undefined ? null : openId}
            desk={props.desk}
            flagsOf={props.flagsOf}
            ghostsAfter={props.ghostsAfter}
            onOpen={(line, row) => {
              rowRef.current = row;
              setOpenId(line);
            }}
          />
          <li>
            <AddRow
              label={t.sheets.items.add}
              disabled={atLimit}
              onClick={() => {
                rowRef.current = null;
                added.start();
              }}
            />
          </li>
        </ul>
      </Card>
      <Card id="scanned-charges" title={s.charges}>
        <ul aria-labelledby="scanned-charges" className="split-card__rows">
          <ExtraRows
            items={items}
            currency={currency}
            members={members}
            meId={meId}
            tones={tones}
            open={extra}
            onOpen={(key, from) => {
              if (from !== undefined) onChange(from);
              setExtra(key);
            }}
            onChange={onChange}
          />
          <li>
            <AddExtra
              items={items}
              currency={currency}
              onPick={(kind) => setExtra(pickedKey(kind, items, currency, onChange))}
              onMenu={() => setExtra(null)}
            />
          </li>
        </ul>
      </Card>
      <button type="button" className="card-button card-button--danger" onClick={props.onClear}>
        {s.clearAll}
      </button>
      {props.checks}
      <UseFooter
        items={props.receiptTotal ?? sum}
        printed={props.printedTotal}
        currency={currency}
        totalCheck={props.totalCheck}
        onUse={props.onUse}
      />
      {open === null ? null : (
        <ItemSheet
          line={open}
          currency={currency}
          taxGroups={items.taxGroups ?? []}
          places={props.placesOf(open)}
          reads={props.readsOf(open)}
          combine={props.combineOf(open)}
          returnRef={rowRef}
          panelTarget={props.desk?.panel}
          onPatch={(patch) => {
            if (open === added.draft) added.patch(patch);
            else setLines(items.lines.map((l) => (l.id === open.id ? { ...l, ...patch } : l)));
          }}
          onSave={open === added.draft ? added.save : undefined}
          onDelete={() => {
            // Beside the list the next item opens, so deleting a run needs no trip back to it.
            setOpenId(props.desk === undefined ? null : lineAfterDelete(items.lines, open.id));
            setLines(items.lines.filter((l) => l.id !== open.id));
          }}
          onClose={() => setOpenId(null)}
        />
      )}
    </section>
  );
}

/** The people of the group for the charges, the way back, and the edit of the scan's items. */
function useScanItems() {
  const { ctx, flow, back } = useScanScreen();
  const onChange = (next: ItemsDraft) =>
    flow.session.editDraft((d) => ({ ...d, split: { ...d.split, items: next } }));
  return { ...scanPeople(ctx.state), meId: ctx.memberId, back, onChange };
}

/**
 * "Add item": the new item is held here, out of the list, until Save item adds it. It shows while
 * its id is the open one, so opening another item or closing the sheet drops it.
 */
function useNewItem(
  props: ScannedReceiptProps,
  setOpenId: (id: string | null) => void,
  onChange: (items: ItemsDraft) => void,
) {
  const { items, currency } = props;
  const [draft, setDraft] = useState<ItemLineDraft | null>(props.firstNew ?? null);
  return {
    draft,
    start: () => {
      const line = newItemLine();
      setDraft(line);
      setOpenId(line.id);
    },
    patch: (patch: Partial<ItemLineDraft>) =>
      setDraft((d) => (d === null ? d : { ...d, ...patch })),
    save: saveOf(draft ?? undefined, currency, () => {
      if (draft === null) return;
      setOpenId(null);
      setDraft(null);
      onChange({ ...items, lines: [...items.lines, draft] });
    }),
  };
}

/** On a wide window the open item's row is tinted, and the row under the pointer outlined. */
function rowClass(id: string, openId: string | null, hoverId: string | null): string {
  if (id === openId) return 'split-line scanned__row scanned__row--open';
  return id === hoverId ? 'split-line scanned__row scanned__row--hover' : 'split-line scanned__row';
}

/** The row a pick in "Add tax, tip or charge" opens: a new fee is added first. */
function pickedKey(
  kind: ExtraKind,
  items: ItemsDraft,
  currency: string,
  onChange: (items: ItemsDraft) => void,
): ExtraKey {
  if (kind === 'tax') return 'tax:all';
  if (kind !== 'service') return kind;
  const made = addFee(items, currency);
  onChange(made.items);
  return feeKey(made.id);
}

function priceOf(line: ItemLineDraft, currency: string): number | null {
  const parsed = parseAmountText(line.price, currency, { allowNegative: true });
  return parsed.ok ? parsed.amount : null;
}

function priceText(line: ItemLineDraft, currency: string): string {
  const price = priceOf(line, currency);
  if (price === null) return line.price;
  return `${price < 0 ? '−' : ''}${amountToInputText(Math.abs(price), currency)}`;
}

/** A row per item: its name, "×3" when there are several, and its price. A tap opens it. */
function ItemRows(props: {
  lines: readonly ItemLineDraft[];
  currency: string;
  openId: string | null;
  desk: ScannedReceiptProps['desk'];
  flagsOf: (line: ItemLineDraft) => readonly LineFlag[];
  ghostsAfter: (afterId: string | null) => ReactNode;
  onOpen: (id: string, row: HTMLElement) => void;
}) {
  return props.lines.map((line) => (
    <Fragment key={line.id}>
      <li>
        <button
          type="button"
          className={rowClass(line.id, props.openId, props.desk?.hoverId ?? null)}
          aria-current={props.desk !== undefined && line.id === props.openId ? 'true' : undefined}
          onClick={(e) => props.onOpen(line.id, e.currentTarget)}
          onPointerEnter={() => props.desk?.onHover(line.id)}
          onPointerLeave={() => props.desk?.onHover(null)}
        >
          <span className="scanned__what">
            <span className="split-line__name">
              {line.name}
              {(line.quantity ?? 1) > 1 ? (
                <span className="scanned__qty"> ×{line.quantity}</span>
              ) : null}
            </span>
            <FlagPills flags={props.flagsOf(line)} currency={props.currency} />
          </span>
          <span className="scanned__price">{priceText(line, props.currency)}</span>
        </button>
      </li>
      {props.ghostsAfter(line.id)}
    </Fragment>
  ));
}
