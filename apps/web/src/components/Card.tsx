import {
  useId,
  useRef,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { Link } from '../app/router';
import { ChildLink } from './ChildLink';
import { ChevronRightIcon, PlusIcon } from './icons';
import '../styles/split-card.css';

/*
 * The shared card pieces of the redesign: a card under a mono caps name (Details, Paid by, Split),
 * label/value rows, add rows with a round + tile, More-style navigation rows and a segmented tab
 * row. Screens build forms and lists from these instead of their own markup.
 */

interface CardProps {
  /** Id of the title, for `aria-labelledby` of the card and of controls inside it. */
  id: string;
  title: ReactNode;
  /** The muted part after the title: "· 3 people". */
  count?: ReactNode;
  /** Something at the right end of the name's line, such as "Preset ▾". */
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** A section's name, mono caps above its content; `action` sits at the right end of the line. */
export function SectionLabel({
  id,
  action,
  children,
}: {
  id?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const label = (
    <h2 id={id} className="section-label">
      {children}
    </h2>
  );
  if (action === undefined) return label;
  return (
    <div className="section-label__line">
      {label}
      {action}
    </div>
  );
}

/** A card under its name: the label line, then whatever the screen puts in it (usually `Rows`). */
export function Card({ id, title, count, action, className, children }: CardProps) {
  return (
    <section className="card-section" aria-labelledby={id}>
      <SectionLabel id={id} action={action}>
        {title}
        {count === undefined ? null : <> · {count}</>}
      </SectionLabel>
      <div className={className === undefined ? 'split-card' : `split-card ${className}`}>
        {children}
      </div>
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
  /** A mark before the label, as on More rows (a passkey's device). */
  Icon?: ComponentType<{ className?: string }>;
  label: ReactNode;
  /** A short muted line under the label. */
  sub?: ReactNode;
  className?: string;
  /** The value or control on the right. */
  children?: ReactNode;
}

/** One row: the label (and its second line) on the left, the value on the right. */
export function Row({ Icon, label, sub, className, children }: RowProps) {
  return (
    <li className={className === undefined ? 'split-line' : `split-line ${className}`}>
      {Icon === undefined ? null : <Icon className="icon more__row-icon" />}
      <span className="split-line__who">
        <span className="split-line__name">{label}</span>
        {sub === undefined ? null : <span className="split-line__sub">{sub}</span>}
      </span>
      {children}
    </li>
  );
}

interface LinkRowProps {
  to: string;
  label: ReactNode;
  sub?: ReactNode;
  /** The value on the right, before the ›. */
  value?: ReactNode;
  /** The link's name when the visible words are not enough ("Edit Rent"). */
  name?: string;
}

/** A row of a list in a card that opens the item (a preset, a recurring bill). */
export function LinkRow({ to, label, sub, value, name }: LinkRowProps) {
  return (
    <li>
      <Link className="split-line link-row" to={to} aria-label={name}>
        <span className="split-line__who">
          <span className="split-line__name">{label}</span>
          {sub === undefined ? null : <span className="split-line__sub">{sub}</span>}
        </span>
        {value === undefined ? null : <span className="link-row__value">{value}</span>}
        <ChevronRightIcon className="icon link-row__chevron" />
      </Link>
    </li>
  );
}

interface AddRowProps {
  label: ReactNode;
  /** The mark in the round tile; + by default. */
  Icon?: ComponentType<{ className?: string }>;
  disabled?: boolean;
  /** A red row for Delete; it opens the confirm sheet. */
  danger?: boolean;
  /** The name when the visible words are not enough ("Delete Rent"). */
  name?: string;
  /** The button, for focus to come back to when a sheet it opened closes. */
  ref?: Ref<HTMLButtonElement>;
  onClick: () => void;
}

/**
 * An action as a list row: round tile, then the label in body text (Add a member, Add item,
 * Pause, Delete).
 */
export function AddRow({
  label,
  Icon = PlusIcon,
  disabled,
  danger,
  name,
  ref,
  onClick,
}: AddRowProps) {
  return (
    <button
      ref={ref}
      type="button"
      className={danger === true ? 'add-row add-row--danger' : 'add-row'}
      disabled={disabled}
      aria-label={name}
      onClick={onClick}
    >
      <Icon className="icon" />
      {label}
    </button>
  );
}

/** A card of More-style rows under its name (board More). */
export function RowGroup(props: { id: string; heading: string; children: ReactNode }) {
  return (
    <Card id={props.id} title={props.heading}>
      <Rows>{props.children}</Rows>
    </Card>
  );
}

interface RowTextProps {
  label: ReactNode;
  sub?: ReactNode;
  /** A short value before the end mark, such as "GBP" or "None". */
  value?: ReactNode;
  /** The mark on the left; without it an empty slot keeps the text in line with the rows above. */
  Icon?: ComponentType<{ className?: string }>;
}

interface NavRowProps extends RowTextProps {
  to: string;
  /** Shown muted and not a link, such as Open the summary while the period runs backwards. */
  disabled?: boolean;
}

/** The icon, label, second line and value of a More-style row. */
function RowText({ label, sub, value, subId, Icon }: RowTextProps & { subId?: string }) {
  return (
    <>
      {Icon === undefined ? (
        <span className="more__row-icon" aria-hidden="true" />
      ) : (
        <Icon className="icon more__row-icon" />
      )}
      <span className="more__row-text">
        <span className="more__row-label">{label}</span>
        {sub === undefined ? null : (
          <span id={subId} className="more__row-sub">
            {sub}
          </span>
        )}
      </span>
      {value === undefined ? null : <span className="more__row-value">{value}</span>}
    </>
  );
}

/** A More-style row that only shows something, such as the group currency. */
export function InfoRow(text: RowTextProps) {
  return (
    <div className="more__row">
      <RowText {...text} />
    </div>
  );
}

/** A row that opens another screen (board More): icon, label, second line, ›. */
export function NavRow({ to, disabled, ...text }: NavRowProps) {
  if (disabled === true) {
    return (
      <span className="more__row more__row--disabled" aria-disabled="true">
        <RowText {...text} />
        <ChevronRightIcon className="icon more__row-chevron" />
      </span>
    );
  }
  return (
    // Back on the opened screen returns here, also where its fixed parent is another screen.
    <ChildLink to={to} className="more__row">
      <RowText {...text} />
      <ChevronRightIcon className="icon more__row-chevron" />
    </ChildLink>
  );
}

interface ActionRowProps extends RowTextProps {
  /** The mark on the right: › by default, a download arrow for a file, none for a step done here. */
  End?: ComponentType<{ className?: string }> | null;
  /** Red: a step that removes something, such as Delete account. */
  danger?: boolean;
  disabled?: boolean;
  /** The button's name when the label alone does not say what it does; the sub line describes it. */
  name?: string;
  onClick: () => void;
}

/** A More-style row that does something on this screen, such as a download or opening a sheet. */
export function ActionRow(props: ActionRowProps) {
  const { End = ChevronRightIcon, name, danger, disabled, onClick, ...text } = props;
  const subId = useId();
  return (
    <button
      type="button"
      className={
        danger ? 'more__row more__row--button more__row--danger' : 'more__row more__row--button'
      }
      disabled={disabled}
      aria-label={name}
      aria-describedby={name === undefined || text.sub === undefined ? undefined : subId}
      onClick={onClick}
    >
      <RowText {...text} subId={subId} />
      {End === null ? null : <End className="icon more__row-chevron" />}
    </button>
  );
}

interface OpenRowProps {
  label: ReactNode;
  sub?: ReactNode;
  /** A link to this path; without it the row is a button. */
  to?: string;
  onClick?: () => void;
  /** Shown muted and not usable. */
  disabled?: boolean;
  /** Shown before the ›, such as small pictures. */
  aside?: ReactNode;
}

/** A card row that opens something: the label, its second line and a ›. */
export function OpenRow({ label, sub, to, onClick, disabled, aside }: OpenRowProps) {
  const body = (
    <>
      <span className="split-line__who">
        <span className="split-line__name">{label}</span>
        {sub === undefined ? null : <span className="split-line__sub">{sub}</span>}
      </span>
      {aside}
      <ChevronRightIcon className="icon more__row-chevron" />
    </>
  );
  let row = (
    <span className="open-row" aria-disabled="true">
      {body}
    </span>
  );
  if (disabled !== true && to !== undefined) {
    row = (
      <Link className="open-row" to={to}>
        {body}
      </Link>
    );
  } else if (disabled !== true) {
    row = (
      <button type="button" className="open-row" onClick={onClick}>
        {body}
      </button>
    );
  }
  return <li className="split-line">{row}</li>;
}

interface FileRowProps {
  id: string;
  label: ReactNode;
  sub?: ReactNode;
  /** The chosen file's name, or "Choose a CSV" before one is picked. */
  value: string;
  accept: string;
  disabled?: boolean;
  onFile: (file: File) => void;
}

/** A card row that picks a file: "File · Choose a CSV ›". A native file input over the row picks. */
export function FileRow({ id, label, sub, value, accept, disabled, onFile }: FileRowProps) {
  return (
    <Row label={<label htmlFor={id}>{label}</label>} sub={sub} className="pick-row">
      <span className="pick-row__value" aria-hidden="true">
        {value} ›
      </span>
      <input
        id={id}
        className="pick-row__input"
        type="file"
        accept={accept}
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file !== undefined) onFile(file);
        }}
      />
    </Row>
  );
}

interface SelectRowProps<T extends string> {
  id: string;
  label: ReactNode;
  sub?: ReactNode;
  value: T;
  options: readonly T[];
  /** The options under headings ("Common currencies", "All currencies") instead of `options`. */
  groups?: readonly { label: string; options: readonly T[] }[];
  /** The words of each option; the chosen one shows on the right with a ▾. */
  name: (option: T) => string;
  /** The select's own name when the visible label is not enough ("Match for Ana"). */
  selectLabel?: string;
  /** Options shown but not choosable. */
  optionDisabled?: (option: T) => boolean;
  invalid?: boolean;
  disabled?: boolean;
  onChange: (option: T) => void;
}

/** The chosen option's words with a ▾, and a native select over the whole row that picks. */
function Choice<T extends string>(props: SelectRowProps<T> & { valueClass: string }) {
  const option = (o: T) => (
    <option key={o} value={o} disabled={props.optionDisabled?.(o)}>
      {props.name(o)}
    </option>
  );
  return (
    <>
      <span className={props.valueClass} aria-hidden="true">
        {props.name(props.value)} ▾
      </span>
      <select
        id={props.id}
        className="pick-row__input"
        aria-label={props.selectLabel}
        aria-invalid={props.invalid === true ? true : undefined}
        value={props.value}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.value as T)}
      >
        {props.groups === undefined
          ? props.options.map(option)
          : props.groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.options.map(option)}
              </optgroup>
            ))}
      </select>
    </>
  );
}

/** A card row whose value is a choice: "Period · All ▾". A native select over the row picks. */
export function SelectRow<T extends string>(props: SelectRowProps<T>) {
  return (
    <Row
      label={<label htmlFor={props.id}>{props.label}</label>}
      sub={props.sub}
      className="pick-row"
    >
      <Choice {...props} valueClass="pick-row__value" />
    </Row>
  );
}

/** A More-style row whose value is a choice: icon, label, "All ▾" (board Export, Period). */
export function PickRow<T extends string>({
  Icon,
  ...props
}: SelectRowProps<T> & Pick<RowTextProps, 'Icon'>) {
  return (
    <FieldRow
      Icon={Icon}
      label={<label htmlFor={props.id}>{props.label}</label>}
      sub={props.sub}
      className="pick-row"
    >
      <Choice {...props} valueClass="more__row-value" />
    </FieldRow>
  );
}

/** A More-style row with a control on the right, such as a date. Its label names the control. */
export function FieldRow({
  className,
  children,
  ...text
}: Omit<RowTextProps, 'value'> & { className?: string; children: ReactNode }) {
  return (
    <div className={className === undefined ? 'more__row' : `more__row ${className}`}>
      <RowText {...text} />
      {children}
    </div>
  );
}

interface SegmentsProps<T extends string> {
  label: string;
  options: readonly T[];
  /** The chosen option, or every option that is on when several can be. */
  value: T | readonly T[];
  /** The words on each option. */
  name: (option: T) => string;
  disabled?: (option: T) => boolean;
  /** Lets a long row (five periods) scroll sideways instead of squeezing. */
  scroll?: boolean;
  /** A class for where the screen places the row, such as `period-control`. */
  className?: string;
  onChange: (option: T) => void;
}

/**
 * A choice as the same segmented row as Tabs, for a choice that shows no panel of its own
 * (All items / Some items, the summary period, the scan readers). Pressed buttons in a group.
 */
export function Segments<T extends string>(props: SegmentsProps<T>) {
  const on = (option: T) =>
    typeof props.value === 'string' ? props.value === option : props.value.includes(option);
  return (
    <div
      role="group"
      aria-label={props.label}
      className={[
        'split-card__methods',
        props.scroll === true ? 'segments--scroll' : '',
        props.className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {props.options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={on(option)}
          disabled={props.disabled?.(option) === true}
          onClick={() => props.onChange(option)}
        >
          {props.name(option)}
        </button>
      ))}
    </div>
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
