import type { Transfer } from '@balance/core';
import type { ReactNode } from 'react';
import { Link } from '../app/router';
import type { BalanceView } from '../features/settlements/model';
import { t } from '../i18n';
import { CheckIcon, ChevronRightIcon } from './icons';
import { formatAmount } from './money';

const b = t.balances;

/*
 * The soft accent card of transfers (boards Main, BalancesOwed, BalancesSquare, PersonSeveral): a
 * mono head line, then my transfers as rows with a round button and the others' as muted lines.
 * Every row opens the transfer (Settle up or Pay).
 */

interface TransferCardProps {
  /** The card's accessible name. */
  label: string;
  /** "You pay 2", in the accent. */
  title: ReactNode;
  /** The muted sum after the title. */
  total?: ReactNode;
  /** A link at the end of the head line, such as Settle up ›. */
  action?: { to: string; text: string };
  /** Layout glue from the screen (a margin). */
  className?: string;
  children: ReactNode;
}

export function TransferCard({
  label,
  title,
  total,
  action,
  className,
  children,
}: TransferCardProps) {
  return (
    <section
      aria-label={label}
      className={`rounded-card border border-accent-soft-border bg-accent-soft px-4 pt-3 pb-2 text-text ${className ?? ''}`}
    >
      <p className="m-0 mb-0.5 flex items-center gap-2 font-mono text-xs">
        <span className="flex-1 font-bold text-accent-text">{title}</span>
        {total === undefined ? null : <span className="text-text-muted">{total}</span>}
        {action === undefined ? null : (
          // A 24px target (WCAG 2.5.8): the head grows to 24 high for it.
          <Link
            className="ml-3 inline-flex min-h-[24px] items-center gap-[0.35em] font-semibold no-underline hover:underline"
            to={action.to}
          >
            {action.text}
            <span aria-hidden="true">›</span>
          </Link>
        )}
      </p>
      {children}
    </section>
  );
}

/** A round button at the end of a transfer: an accent chevron to pay, a quiet tick to receive. */
export function RoundGo({ kind, big = false }: { kind: 'pay' | 'receive'; big?: boolean }) {
  const pays = kind === 'pay';
  const Icon = pays ? ChevronRightIcon : CheckIcon;
  const tone = pays
    ? 'bg-primary text-on-primary'
    : big
      ? 'border border-chip-border bg-surface text-accent-text'
      : 'border border-accent-soft-border bg-surface text-success';
  return (
    <span
      className={`grid flex-none place-items-center rounded-pill ${big ? 'size-tile' : 'size-tile-sm'} ${tone}`}
      aria-hidden="true"
    >
      <Icon className={`stroke-[2.2] ${big ? 'size-icon-lg' : 'size-icon-xs'}`} />
    </span>
  );
}

interface TransferRowProps {
  x: Transfer;
  view: BalanceView;
  meId: string;
  /** Where the row opens: Settle up or Pay, with the transfer filled in. */
  to: string;
  state?: unknown;
}

/**
 * One transfer of mine: "You → Ines", the amount and the round button, a chevron to pay or a
 * tick to mark it received.
 */
export function TransferRow({ x, view, meId, to, state }: TransferRowProps) {
  const pays = x.from === meId;
  const amount = formatAmount(x.amount, view.currency);
  const other = view.nameOf(pays ? x.to : x.from);
  return (
    <Link
      className="group flex min-h-button items-center gap-3 border-accent-soft-border text-text no-underline [&+&]:border-t"
      to={to}
      state={state}
      aria-label={pays ? b.payLabel(other, amount) : b.receiveLabel(amount, other)}
    >
      <span className="min-w-0 flex-1 font-mono text-sm wrap-break-word group-hover:underline">
        {pays ? b.routeFromYou(other) : b.routeToYou(other)}
      </span>
      <span className="amount font-bold whitespace-nowrap">{amount}</span>
      <RoundGo kind={pays ? 'pay' : 'receive'} />
    </Link>
  );
}

/** A muted line for a transfer between others, or a link to more of them. */
export function OtherTransfer(props: { text: string; to: string; state?: unknown }) {
  return (
    <Link
      className="group flex min-h-[40px] items-center gap-2 border-t border-accent-soft-border font-mono text-xs text-text-muted no-underline"
      to={props.to}
      state={props.state}
    >
      <span className="min-w-0 flex-1 wrap-break-word group-hover:underline">{props.text}</span>
      <ChevronRightIcon className="size-icon-xs flex-none stroke-[2.2]" />
    </Link>
  );
}
