import { lazy, Suspense, type ComponentProps } from 'react';
import { preloaded } from '../../app/lazy';

// The rate card shows only for another currency, so it loads then; it is preloaded for offline.
const RateSection = lazy(
  preloaded(() =>
    import('../../components/form/RateSection').then((m) => ({ default: m.RateSection })),
  ),
);

/** `RateSection`, loaded when the form is in another currency than the group's. */
export function RateCard(props: ComponentProps<typeof RateSection>) {
  if (props.rate.status === 'same') return null;
  return (
    <Suspense fallback={null}>
      <RateSection {...props} />
    </Suspense>
  );
}
