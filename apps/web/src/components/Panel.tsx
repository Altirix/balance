import type { HTMLAttributes, ReactNode } from 'react';
import '../styles/panel.css';

type PanelProps = Omit<HTMLAttributes<HTMLElement>, 'className'> & {
  /** `section` for a panel with its own heading, `fieldset` for a group of choices. */
  as?: 'div' | 'section' | 'fieldset';
  /** `tight`: the same room on every side (the compare view's boxes). */
  look?: 'tight';
  /** No fill: the frame alone, on the page colour (a choice of members, of the totals). */
  plain?: boolean;
  /** A class for how the screen lays out what is inside. */
  className?: string;
  children: ReactNode;
};

/**
 * A framed box of content that is not rows, its heading inside: the sums of a receipt's
 * members, the charges spread over them, a reading to compare. A list of rows is a `Card`.
 */
export function Panel(props: PanelProps) {
  const { as: Tag = 'div', look, plain, className, children, ...rest } = props;
  const classes = [
    'panel',
    look === undefined ? '' : `panel--${look}`,
    plain === true ? 'panel--plain' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <Tag className={classes} {...rest}>
      {children}
    </Tag>
  );
}
