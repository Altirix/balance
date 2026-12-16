import type { ComponentProps } from 'react';
import { PageHeader } from './PageHeader';

type LoadingScreenProps = ComponentProps<typeof PageHeader> & { text: string; className?: string };

/** A screen while its group loads: the header and one status line. */
export function LoadingScreen({ text, className, ...header }: LoadingScreenProps) {
  return (
    <section aria-labelledby="screen-title" className={className}>
      <PageHeader {...header} />
      <p role="status" className="field__hint">
        {text}
      </p>
    </section>
  );
}
