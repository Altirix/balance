import type { ComponentType, Ref } from 'react';
import { TrashIcon } from './icons';

/** A framed icon button at the end of the header pill, such as Share group link (board Main). */
export function HeaderButton(props: {
  label: string;
  Icon: ComponentType<{ className?: string }>;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="icon-button icon-button--framed"
      aria-label={props.label}
      onClick={props.onClick}
    >
      <props.Icon className="icon icon-button__icon" />
    </button>
  );
}

/** The red trash at the end of the header pill: it removes what the screen shows, and asks first. */
export function HeaderDelete(props: {
  label: string;
  onClick: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={props.ref}
      type="button"
      className="icon-button icon-button--framed header-delete"
      aria-label={props.label}
      aria-haspopup="dialog"
      onClick={props.onClick}
    >
      <TrashIcon className="icon" />
    </button>
  );
}
