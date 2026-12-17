import {
  type KeyboardEvent,
  useCallback,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import '../styles/dropdown.css';

/**
 * The app's dropdown panel (Preset ▾, Paid by ▾, Day of month ▾): a raised card under its trigger,
 * over the rows below, which stay in place. Escape or a tap outside closes it and gives focus back
 * to the trigger. The nearest positioned parent (the row or card) places it.
 */
export function DropdownPanel(props: {
  triggerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  className?: string;
  /** Scroll the panel and its chosen option into view when it opens. */
  scrollTo?: boolean;
  children: ReactNode;
}) {
  const { triggerRef, onClose, scrollTo } = props;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const first =
      ref.current?.querySelector<HTMLElement>('[aria-selected="true"]') ??
      ref.current?.querySelector<HTMLElement>('[role="option"], button, input');
    first?.focus({ preventScroll: true });
    if (scrollTo === true) {
      // A long list (currencies, days) shows its chosen option, and the panel itself is in view.
      first?.scrollIntoView?.({ block: 'nearest' });
      ref.current?.scrollIntoView?.({ block: 'nearest' });
    }
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || triggerRef.current?.contains(target)) return;
      onClose();
    };
    // Escape closes the panel first (not a sheet it is in), wherever focus went inside it.
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [onClose, triggerRef, scrollTo]);
  return (
    <div
      ref={ref}
      className={props.className === undefined ? 'dropdown' : `dropdown ${props.className}`}
    >
      {props.children}
    </div>
  );
}

export interface DropdownProps<T extends string> {
  id: string;
  value: T;
  options: readonly T[];
  /** The options under headings ("Common currencies", "All currencies") instead of `options`. */
  groups?: readonly { label: string; options: readonly T[] }[];
  /** The words of each option. */
  name: (option: T) => string;
  /** Options shown but not choosable. */
  optionDisabled?: (option: T) => boolean;
  /** The trigger's name when no `<label htmlFor>` names it. */
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  invalid?: boolean;
  disabled?: boolean;
  /** The trigger: a row-wide clear button (`pick-row__input`) or a visible value. */
  className: string;
  /** What the trigger shows; the chosen option's words by default. */
  children?: ReactNode;
  onChange: (option: T) => void;
}

/**
 * A choice from a short list, in the app's own dropdown instead of the browser's: the trigger
 * opens a list with a tick on the chosen option; a tap, or Enter on the option the arrow keys
 * reach, picks it and closes the list.
 */
export function Dropdown<T extends string>(props: DropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const close = useCallback(() => setOpen(false), []);
  const pick = (option: T) => {
    if (props.optionDisabled?.(option) === true) return;
    setOpen(false);
    triggerRef.current?.focus();
    if (option !== props.value) props.onChange(option);
  };
  return (
    <>
      <button
        ref={triggerRef}
        id={props.id}
        type="button"
        role="combobox"
        className={props.className}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={props.label}
        aria-labelledby={props.labelledBy}
        aria-describedby={props.describedBy}
        aria-invalid={props.invalid === true ? true : undefined}
        disabled={props.disabled}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        {props.children ?? props.name(props.value)}
      </button>
      {open ? (
        <DropdownPanel triggerRef={triggerRef} onClose={close} scrollTo>
          <DropdownList {...props} listId={listId} onPick={pick} onClose={close} />
        </DropdownPanel>
      ) : null}
    </>
  );
}

/** The options of an open dropdown, under their headings, with a tick on the chosen one. */
export function DropdownList<T extends string>(
  props: Pick<
    DropdownProps<T>,
    'id' | 'value' | 'options' | 'groups' | 'name' | 'optionDisabled' | 'label' | 'labelledBy'
  > & { listId: string; onPick: (option: T) => void; onClose: () => void },
) {
  const groups = props.groups ?? [{ label: '', options: props.options }];
  return (
    <div
      id={props.listId}
      role="listbox"
      aria-label={props.label}
      aria-labelledby={props.label === undefined ? (props.labelledBy ?? props.id) : undefined}
      onKeyDown={(event) => moveFocus(event, props.onClose)}
    >
      {groups.map((group) => (
        <div
          key={group.label}
          role={group.label === '' ? undefined : 'group'}
          aria-label={group.label === '' ? undefined : group.label}
        >
          {group.label === '' ? null : (
            <p className="dropdown__title" aria-hidden="true">
              {group.label}
            </p>
          )}
          {group.options.map((option) => (
            <Option
              key={option}
              chosen={option === props.value}
              disabled={props.optionDisabled?.(option) === true}
              onPick={() => props.onPick(option)}
            >
              {props.name(option)}
            </Option>
          ))}
        </div>
      ))}
    </div>
  );
}

function Option(props: {
  chosen: boolean;
  disabled: boolean;
  onPick: () => void;
  children: ReactNode;
}) {
  return (
    <div
      role="option"
      tabIndex={-1}
      className="dropdown__option"
      aria-selected={props.chosen}
      aria-disabled={props.disabled ? true : undefined}
      onClick={props.onPick}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        props.onPick();
      }}
    >
      <span>{props.children}</span>
      {props.chosen ? (
        <span className="dropdown__tick" aria-hidden="true">
          ✓
        </span>
      ) : null}
    </div>
  );
}

/** Arrow keys, Home and End move between the options that can be picked; Tab closes the list. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>, close: () => void) {
  const options = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(
      '[role="option"]:not([aria-disabled="true"])',
    ),
  ];
  const at = options.indexOf(document.activeElement as HTMLElement);
  const last = options.length - 1;
  const to: Record<string, number> = {
    ArrowDown: Math.min(at + 1, last),
    ArrowUp: Math.max(at - 1, 0),
    Home: 0,
    End: last,
  };
  const next = to[event.key];
  if (next === undefined) {
    if (event.key === 'Tab') close();
    return;
  }
  event.preventDefault();
  options[next]?.focus();
}
