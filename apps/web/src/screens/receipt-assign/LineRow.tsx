import { useRef } from 'react';
import { ScalesIcon } from '../../components/icons';
import { t } from '../../i18n';
import { isolateRtl } from '../../i18n/rtl';
import { formatAmount } from '../../features/expenses/format';

import { LONG_PRESS_MS, WEIGHT_UI_MAX } from '../../features/receipt-assign/constants';
import {
  whoText,
  type AssignMember,
  type ReceiptLineView,
} from '../../features/receipt-assign/model';
import { lineCouponText, lineTaxText } from '../../features/receipt-assign/line-text';
import { MemberAvatar } from '../../components/MemberAvatar';
import { LinePeek, type PeekTarget } from '../receipt-pictures/LinePeek';

interface LineRowProps {
  line: ReceiptLineView;
  /** Avatar tones by member, in join order. */
  tones: ReadonlyMap<string, number>;
  /** Where the line was read on the kept receipt picture. Null: no handle. */
  peek?: PeekTarget | null;
  currency: string;
  /** The member that a tap adds or removes. */
  chosen: AssignMember;
  members: readonly AssignMember[];
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  onOpenChange: (open: boolean) => void;
  onWeight: (memberId: string, weight: number) => void;
}

/**
 * One receipt line: a large toggle button for the chosen member, and a Shares button that opens
 * the weights. A long press on the line opens the weights too. The label says who is on the line
 * in words, so colour is never the only sign.
 */
export function LineRow(props: LineRowProps) {
  const { line, currency, chosen, members, open, disabled } = props;
  const s = t.receipt.assign;
  const timer = useRef<number | null>(null);
  const longPressed = useRef(false);
  // The name is typed text: isolate it so right to left letters cannot reorder the sentence.
  const item = isolateRtl(line.label);
  // What the taker pays: with tax on top and a tax code this includes the tax of the line.
  const price = formatAmount(line.gross, currency);
  const taxText = lineTaxText(line, currency);
  const couponText = lineCouponText(line, currency);
  const extra = [couponText, taxText].filter((x): x is string => x !== null).join(', ');
  const on = line.assignees.some((a) => a.memberId === chosen.id);
  const assigned = line.assignees.length > 0;
  const panelId = `assign-shares-${line.id}`;
  const hintId = `assign-hint-${line.id}`;

  const stop = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  return (
    <li
      className={`assign-line${assigned ? '' : ' assign-line--free'}${props.peek == null ? '' : ' line-peek-row'}`}
    >
      <div className="assign-line__row">
        {/* A long press on the line opens the weights, so the handle is the way to the peek. */}
        {props.peek == null ? null : <LinePeek target={props.peek} />}
        <button
          type="button"
          className="assign-line__toggle"
          aria-pressed={on}
          aria-label={`${s.lineLabel(item, price, whoText(line))}${extra === '' ? '' : `, ${extra}`}`}
          aria-describedby={hintId}
          disabled={disabled}
          onPointerDown={() => {
            longPressed.current = false;
            stop();
            timer.current = window.setTimeout(() => {
              longPressed.current = true;
              timer.current = null;
              props.onOpenChange(true);
            }, LONG_PRESS_MS);
          }}
          onPointerUp={stop}
          onPointerCancel={stop}
          onPointerLeave={stop}
          onContextMenu={(e) => {
            if (longPressed.current) e.preventDefault();
          }}
          onClick={() => {
            if (longPressed.current) {
              longPressed.current = false;
              return;
            }
            props.onToggle();
          }}
        >
          <span className="assign-line__text" aria-hidden="true">
            <span className="assign-line__name" dir="auto">
              {line.label}
              {line.quantity !== null && line.quantity > 1 ? (
                <span className="assign-line__qty"> {s.quantityOf(line.quantity)}</span>
              ) : null}
            </span>
            {couponText !== null ? <span className="assign-line__note">{couponText}</span> : null}
          </span>
          <TaxMark line={line} title={taxText} />
          <LineAvatars line={line} tones={props.tones} />
          <span className="assign-line__price" aria-hidden="true">
            {price}
          </span>
        </button>
        <button
          type="button"
          className="button button--secondary assign-line__shares"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          aria-label={s.sharesButton(item)}
          disabled={disabled}
          onClick={() => props.onOpenChange(!open)}
        >
          {open ? <span aria-hidden="true">✓</span> : <ScalesIcon />}
        </button>
      </div>
      <span id={hintId} className="sr-only">
        {on ? s.tapRemove(chosen.name) : s.tapAdd(chosen.name)}
      </span>
      {open ? (
        <div id={panelId} role="group" aria-label={s.sharesGroup(item)} className="assign-shares">
          <p className="field__hint">{s.sharesHint}</p>
          <ul className="assign-shares__list">
            {members.map((m) => {
              const weight = line.assignees.find((a) => a.memberId === m.id)?.weight ?? 0;
              return (
                <li key={m.id} className="assign-shares__row">
                  <span className="assign-shares__who">
                    <MemberAvatar name={m.name} index={props.tones.get(m.id) ?? 0} size="row" />
                    <span>{m.name}</span>
                  </span>
                  <span className="assign-shares__stepper">
                    <button
                      type="button"
                      className="button button--secondary assign-shares__step"
                      aria-label={s.fewer(m.name, item)}
                      disabled={disabled || weight === 0}
                      onClick={() => props.onWeight(m.id, weight - 1)}
                    >
                      <span aria-hidden="true">−</span>
                    </button>
                    <span
                      className="assign-shares__value"
                      role="status"
                      aria-label={s.shareValue(m.name, weight, line.totalWeight)}
                    >
                      {s.shareShort(weight, line.totalWeight)}
                    </span>
                    <button
                      type="button"
                      className="button button--secondary assign-shares__step"
                      aria-label={s.more(m.name, item)}
                      disabled={disabled || weight >= WEIGHT_UI_MAX}
                      onClick={() => props.onWeight(m.id, weight + 1)}
                    >
                      <span aria-hidden="true">+</span>
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </li>
  );
}

/** The tax code and rate of a line, when the receipt printed one. */
function TaxMark({ line, title }: { line: ReceiptLineView; title: string | null }) {
  if (line.taxCode === null) return null;
  return (
    <span className="assign-line__tax" aria-hidden="true" title={title ?? undefined}>
      {line.taxCode}
      {line.rate !== null ? <span className="assign-line__rate"> {line.rate}%</span> : null}
    </span>
  );
}

/** Up to three avatars and "+N", or the empty mark of a line nobody has. */
function LineAvatars({
  line,
  tones,
}: {
  line: ReceiptLineView;
  tones: ReadonlyMap<string, number>;
}) {
  return (
    <span className="assign-line__avatars" aria-hidden="true">
      {line.assignees.length > 0 ? (
        <>
          {line.assignees.slice(0, 3).map((a) => (
            <MemberAvatar
              key={a.memberId}
              name={a.name}
              index={tones.get(a.memberId) ?? 0}
              size="mini"
            />
          ))}
          {line.assignees.length > 3 ? (
            <span className="assign-line__more">+{line.assignees.length - 3}</span>
          ) : null}
        </>
      ) : (
        <span className="assign-line__mark" title={t.receipt.assign.noOne} />
      )}
    </span>
  );
}
