import { useRef, type ComponentType, type KeyboardEvent, type ReactNode } from 'react';
import { ChildLink } from './ChildLink';
import { ChevronRightIcon, PlusIcon } from './icons';
import '../styles/split-card.css';

/*
 * The shared card pieces of the redesign: a card with a mono title (Details, Paid by, Split),
 * label/value rows, add rows with a round + tile, More-style navigation rows and a segmented tab
 * row. Screens build forms and lists from these instead of their own markup.
 */

interface CardProps {
  /** Id of the title, for `aria-labelledby` of the card and of controls inside it. */
  id: string;
  title: ReactNode;
  /** The muted part after the title: "· 3 people". */
  count?: ReactNode;
  /** Something on the right of the head, such as "Preset ▾". */
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** A card: the head line, then whatever the screen puts in it (usually `Rows`). */
export function Card({ id, title, count, action, className, children }: CardProps) {
  return (
    <section
      className={className === undefined ? 'split-card' : `split-card ${className}`}
      aria-labelledby={id}
    >
      <div className="split-card__head">
        <h2 id={id} className="split-card__title">
          {title}
          {count === undefined ? null : (
            <>
              {' '}
              <span className="split-card__count">· {count}</span>
            </>
          )}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The list of rows inside a card. */
export function Rows({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="split-card__rows">
      {children}
    </ul>
  );
}

interface RowProps {
  label: ReactNode;
  /** A short muted line under the label. */
  sub?: ReactNode;
  className?: string;
  /** The value or control on the right. */
  children?: ReactNode;
}

/** One row: the label (and its second line) on the left, the value on the right. */
export function Row({ label, sub, className, children }: RowProps) {
  return (
    <li className={className === undefined ? 'split-line' : `split-line ${className}`}>
      <span className="split-line__who">
        <span className="split-line__name">{label}</span>
        {sub === undefined ? null : <span className="split-line__sub">{sub}</span>}
      </span>
      {children}
    </li>
  );
}

interface AddRowProps {
  label: ReactNode;
  /** The mark in the round tile; + by default. */
  Icon?: ComponentType<{ className?: string }>;
  disabled?: boolean;
  onClick: () => void;
}

/** An add action as a list row: round + tile, then the label in body text (Add a member, Add item). */
export function AddRow({ label, Icon = PlusIcon, disabled, onClick }: AddRowProps) {
  return (
    <button type="button" className="add-row" disabled={disabled} onClick={onClick}>
      <Icon className="icon" />
      {label}
    </button>
  );
}

interface NavRowProps {
  to: string;
  label: ReactNode;
  sub?: ReactNode;
  Icon: ComponentType<{ className?: string }>;
}

/** A row that opens another screen (board More): icon, label, second line, ›. */
export function NavRow({ to, label, sub, Icon }: NavRowProps) {
  return (
    // Back on the opened screen returns here, also where its fixed parent is another screen.
    <ChildLink to={to} className="more__row">
      <Icon className="icon more__row-icon" />
      <span className="more__row-text">
        <span className="more__row-label">{label}</span>
        {sub === undefined ? null : <span className="more__row-sub">{sub}</span>}
      </span>
      <ChevronRightIcon className="icon more__row-chevron" />
    </ChildLink>
  );
}

interface TabsProps<T extends string> {
  label: string;
  options: readonly T[];
  value: T;
  /** The words on each tab. */
  name: (option: T) => string;
  /** Id of each tab button. */
  tabId: (option: T) => string;
  /** The tab that takes focus on Tab: the chosen one by default. */
  focusable?: T;
  /** Id of the panel the tabs control. */
  controls: string;
  onChange: (option: T) => void;
}

/** A full-width segmented row of tabs, the chosen one raised (Equal / Shares / Exact / Items). */
export function Tabs<T extends string>(props: TabsProps<T>) {
  const refs = useRef(new Map<T, HTMLButtonElement>());
  const focusable = props.focusable ?? props.value;
  const onKey = (event: KeyboardEvent, index: number) => {
    const last = props.options.length - 1;
    const targets: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    const target = targets[event.key];
    const option = target === undefined ? undefined : props.options[target];
    if (option === undefined) return;
    event.preventDefault();
    props.onChange(option);
    refs.current.get(option)?.focus();
  };
  return (
    <div role="tablist" aria-label={props.label} className="split-card__methods">
      {props.options.map((option, index) => (
        <button
          key={option}
          id={props.tabId(option)}
          ref={(el) => {
            if (el === null) refs.current.delete(option);
            else refs.current.set(option, el);
          }}
          type="button"
          role="tab"
          aria-selected={props.value === option}
          aria-controls={props.controls}
          tabIndex={option === focusable ? 0 : -1}
          onClick={() => props.onChange(option)}
          onKeyDown={(e) => onKey(e, index)}
        >
          {props.name(option)}
        </button>
      ))}
    </div>
  );
}
