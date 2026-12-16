import { useEffect, useRef } from 'react';

/** Focus on the element when the step opens, so a screen reader starts at the new step. */
function useFocusOnOpen<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}

/** Step title. It takes focus when the step opens. */
export function StepHeading({ id, children }: { id: string; children: string }) {
  const ref = useFocusOnOpen<HTMLHeadingElement>();
  return (
    <h2 id={id} ref={ref} tabIndex={-1} className="import__step-title">
      {children}
    </h2>
  );
}

/** The same for a step whose title is a card title: the words inside the card's heading. */
export function StepTitle({ children }: { children: string }) {
  const ref = useFocusOnOpen<HTMLSpanElement>();
  return (
    <span ref={ref} tabIndex={-1} className="import__step-focus">
      {children}
    </span>
  );
}
