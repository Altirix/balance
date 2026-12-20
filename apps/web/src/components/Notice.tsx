import type { ReactNode } from 'react';

/** True for what React draws as nothing: a message that is off. */
const empty = (children: ReactNode) =>
  children === null || children === undefined || children === false || children === '';

/**
 * A notice line: info (grey), success, warning or error. `look="bar"` is the short line under a
 * control row, with a bar in the tone colour at its start. `role="alert"` reads an error out as it appears,
 * `status` a quiet change. Draws nothing when `children` is empty, so a place can pass
 * `{failed && text}` instead of wrapping the notice in a condition.
 */
export function Notice({
  children,
  tone = 'info',
  look,
  role,
  id,
  className,
}: {
  children?: ReactNode;
  tone?: 'info' | 'success' | 'warning' | 'error';
  look?: 'bar';
  role?: 'alert' | 'status';
  id?: string;
  className?: string;
}) {
  if (empty(children)) return null;
  const toneClass = tone === 'info' ? '' : ` notice--${tone}`;
  const lookClass = look === undefined ? '' : ` notice--${look}`;
  return (
    <p
      id={id}
      role={role}
      className={`notice${toneClass}${lookClass}${className ? ` ${className}` : ''}`}
    >
      {children}
    </p>
  );
}

/** The red line under a field or a form, read out as it appears. Nothing when `children` is empty. */
export function FieldError({ children, id }: { children?: ReactNode; id?: string }) {
  if (empty(children)) return null;
  return (
    <p id={id} role="alert" className="field__error">
      {children}
    </p>
  );
}
