/** Focus on the element when the step opens, so a screen reader starts at the new step. */
const focusOnOpen = (element: HTMLElement | null) => {
  element?.focus();
};

/** Step title. It takes focus when the step opens. */
export function StepHeading({ id, children }: { id: string; children: string }) {
  return (
    <h2 id={id} ref={focusOnOpen} tabIndex={-1} className="import__step-title">
      {children}
    </h2>
  );
}

/** The same for a step whose title is a card title: the words inside the card's heading. */
export function StepTitle({ children }: { children: string }) {
  return (
    <span ref={focusOnOpen} tabIndex={-1} className="import__step-focus">
      {children}
    </span>
  );
}
