import { Fragment, useRef, useState, type ReactNode } from 'react';
import type { LineFlag } from '../../features/scan/flags';
import { LineFlags } from './FlagPills';
import { MAX_RECEIPT_ITEMS } from '@balance/schema';
import { AddRow, Card } from '../../components/Card';
import { snapToTop } from '../../components/into-view';
import { PageHeader } from '../../components/PageHeader';
import { PrintedName } from '../../components/PrintedName';
import { amountToInputText, formatAmount } from '../../components/money';
import {
  addFee,
  type ItemLineDraft,
  printedBeside,
  type ItemsDraft,
  lineAfterDelete,
  linePrice,
  newItemLine,
} from '../../features/expenses/split';
import { scanPeople } from '../../features/scan/people';
import { t } from '../../i18n';
import { AskNames } from '../item-names/AskNames';
import { namesToAsk, withAskedNames } from '../../features/scan/names';
import { ItemSearch, type SearchProps } from '../expenses/ItemSearch';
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
  /** Null while a line does not read. */
  receiptTotal: number | null;
  printedTotal: number | null;
  receipt: ReactNode;
  checks?: ReactNode;
  /** The red total card, in the footer in place of its summary line (board ScanItemsFlags). */
  totalCheck?: ReactNode;
  placesOf: (line: ItemLineDraft) => ReactNode;
  combineOf: (line: ItemLineDraft) => ReactNode;
  flagsOf: (line: ItemLineDraft) => readonly LineFlag[];
  /** The lines only one reader found, shown after the line `afterId` (null: at the top). */
  ghostsAfter: (afterId: string | null) => ReactNode;
  readsOf: (line: ItemLineDraft) => ReactNode;
  openId: string | null;
  /** A receipt typed by hand opens on a new item; its id is the first openId. */
  firstNew?: ItemLineDraft | null;
  onOpen: (id: string | null) => void;
  onClear: () => void;
  onUse: () => void;
  /** Wide windows: the column the open item shows in, and what tells of the pointer. */
  desk?: {
    panel: HTMLElement | null;
    onHover: (id: string | null) => void;
  };
  /** The item under the pointer, else the one the search found. */
  hoverId: string | null;
  search: SearchProps['search'];
}

/** "Items £x · receipt total £y" over "Use these items". */
function UseFooter(props: ScannedReceiptProps & { total: number }) {
  const s = t.scan.scanned;
  const money = (amount: number) => formatAmount(amount, props.currency);
  return (
    <div className="form-actions">
      {props.totalCheck ?? (
        <p role="status" className="text-meta form-actions__summary">
          {s.footer} <strong>{money(props.total)}</strong>
          {props.printedTotal === null ? null : (
            <>
              {' · '}
              {s.footerTotal} <strong>{money(props.printedTotal)}</strong>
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
 * What the scan found (board ScanItemsList): the Items, Charges and Receipt cards, and "Use these
 * items" into the form. Who had what is chosen later, in the form.
 */
export function ScannedReceipt(props: ScannedReceiptProps) {
  const { items, currency } = props;
  const s = t.scan.scanned;
  const { members, meId, tones, back, onChange, naming } = useScanItems();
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
  // Boards ScanItemsList/Clear: the card's figure is the whole, charges included.
  const sum =
    props.receiptTotal ??
    items.lines.reduce((total, l) => total + (linePrice(l, currency) ?? 0), 0);

  return (
    <section aria-labelledby="scan-title" className="scanned">
      <PageHeader
        title={s.title}
        titleId="scan-title"
        titleRef={focusTitle}
        titleFocusable
        backLabel={t.common.back}
        onBack={back}
        action={<span className="text-meta items-view__count">{s.count(items.lines.length)}</span>}
      />
      <ItemSearch lines={items.lines} currency={currency} search={props.search} />
      <Card
        id="scanned-items"
        title={s.items}
        action={<span className="scanned__sum">{formatAmount(sum, currency)}</span>}
      >
        <ul aria-labelledby="scanned-items" className="split-card__rows">
          {props.ghostsAfter(null)}
          <ItemRows
            {...props}
            lines={items.lines}
            openId={props.desk === undefined ? null : openId}
            onOpen={(line, row) => {
              rowRef.current = row;
              setOpenId(line);
            }}
          />
          <AskNames {...naming} names={namesToAsk(items)} />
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
      {props.receipt}
      <button
        type="button"
        className="button button--secondary button--delete button--lone"
        onClick={props.onClear}
      >
        {s.clearAll}
      </button>
      {props.checks}
      <UseFooter {...props} total={props.receiptTotal ?? sum} />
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

function useScanItems() {
  const { ctx, flow, back } = useScanScreen();
  const edit = (change: (items: ItemsDraft) => ItemsDraft) =>
    flow.session.editDraft((d) => ({ ...d, split: { ...d.split, items: change(d.split.items) } }));
  const naming = {
    groupId: ctx.groupId,
    onNamed: (asked: readonly string[], given: readonly (string | null)[]) =>
      edit((items) => withAskedNames(items, asked, given)),
  };
  const onChange = (next: ItemsDraft) => edit(() => next);
  return { ...scanPeople(ctx.state), meId: ctx.memberId, back, onChange, naming };
}

/** "Add item" holds the new item out of the list until Save; opening another drops it. */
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

function rowClass(id: string, openId: string | null, hoverId: string | null): string {
  if (id === openId) return 'split-line scanned__row scanned__row--open';
  return id === hoverId ? 'split-line scanned__row row-found' : 'split-line scanned__row';
}

/** A new fee is added first. */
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

function shownPrice(line: ItemLineDraft, currency: string): string {
  const price = linePrice(line, currency);
  if (price === null) return line.price;
  return `${price < 0 ? '−' : ''}${amountToInputText(Math.abs(price), currency)}`;
}

function ItemRows(props: {
  lines: readonly ItemLineDraft[];
  currency: string;
  openId: string | null;
  desk?: ScannedReceiptProps['desk'];
  hoverId: string | null;
  search: SearchProps['search'];
  flagsOf: (line: ItemLineDraft) => readonly LineFlag[];
  ghostsAfter: (afterId: string | null) => ReactNode;
  onOpen: (id: string, row: HTMLElement) => void;
}) {
  return props.lines.map((line) => (
    <Fragment key={line.id}>
      <li ref={line.id === props.search.foundId ? snapToTop : undefined}>
        <button
          type="button"
          className={rowClass(line.id, props.openId, props.hoverId)}
          aria-current={props.desk !== undefined && line.id === props.openId ? 'true' : undefined}
          onClick={(e) => props.onOpen(line.id, e.currentTarget)}
          onPointerEnter={() => props.desk?.onHover(line.id)}
          onPointerLeave={() => props.desk?.onHover(null)}
        >
          <span className="scanned__what">
            <span className="split-line__name">
              {line.name}
              {(line.quantity ?? 1) > 1 ? (
                <span className="split-line__sub"> ×{line.quantity}</span>
              ) : null}
              <PrintedName name={printedBeside(line)} />
            </span>
            <LineFlags flags={props.flagsOf(line)} currency={props.currency} />
          </span>
          <span className="scanned__price">{shownPrice(line, props.currency)}</span>
        </button>
      </li>
      {props.ghostsAfter(line.id)}
    </Fragment>
  ));
}
