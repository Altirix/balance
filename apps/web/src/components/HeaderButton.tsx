import type { ComponentType } from 'react';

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
      <props.Icon className="size-icon flex-none stroke-[1.8]" />
    </button>
  );
}
