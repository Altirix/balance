import { useEffect, useRef } from 'react';

/** Step title. It takes focus when the step opens, so a screen reader starts at the new step. */
export function StepHeading({ id, children }: { id: string; children: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <h2 id={id} ref={ref} tabIndex={-1} className="import__step-title">
      {children}
    </h2>
  );
}
