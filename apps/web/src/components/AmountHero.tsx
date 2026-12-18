import { createContext, use, type ReactNode } from 'react';
import '../styles/money-hero.css';

/*
 * The big amount of a screen (sweep sheets 02b, 02c, 02e): a mono caps label, the amount at one
 * size, then an optional muted line. Balances, Member, Summary and Expense detail use it; the typed
 * amounts of Add expense, Refund and Settle up share its sizes through money-hero.css.
 */

/**
 * Level of a title hero's heading: 1 when it names the screen, 2 when the hero sits inside
 * another screen (a deleted expense in the Activity change card).
 */
export const TitleLevel = createContext<1 | 2>(1);

/** "−£ 16.00" as the sign and symbol, then the digits, so the hero can colour them apart. */
export function Money({ text }: { text: string }) {
  const digitsAt = text.search(/\d/);
  if (digitsAt <= 0) return <>{text}</>;
  return (
    <>
      <span className="amount-hero__sign">{text.slice(0, digitsAt)}</span>
      {text.slice(digitsAt)}
    </>
  );
}

interface AmountHeroProps {
  label: ReactNode;
  /**
   * How the line above the amount reads: mono caps ("YOU OWE THE GROUP", the default), a plain
   * line (Bill check), or the screen's title (Expense detail; Member: the name, `big`).
   */
  labelKind?: 'caps' | 'line' | { title: string; big?: boolean };
  /** Red for owes, green for owed, muted with the title struck through for a deleted item. */
  tone?: 'owes' | 'owed' | 'settled' | 'deleted';
  /** The muted line under the amount. */
  sub?: ReactNode;
  /** The amount, usually `<Money />`; none while there is nothing to show yet. */
  children?: ReactNode;
}

export function AmountHero({ label, labelKind = 'caps', tone, sub, children }: AmountHeroProps) {
  const Title = use(TitleLevel) === 2 ? 'h2' : 'h1';
  return (
    <div className="amount-hero-text" data-tone={tone}>
      {typeof labelKind === 'object' ? (
        <Title
          id={labelKind.title}
          className={
            labelKind.big === true
              ? 'amount-hero__title amount-hero__title--big'
              : 'amount-hero__title'
          }
        >
          {label}
        </Title>
      ) : (
        <p className={labelKind === 'caps' ? 'amount-hero__label' : 'amount-hero__line'}>{label}</p>
      )}
      {children === undefined ? null : <p className="amount-hero__amount">{children}</p>}
      {sub === undefined ? null : <p className="amount-hero__sub">{sub}</p>}
    </div>
  );
}
