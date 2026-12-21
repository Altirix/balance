import { Suspense, type ComponentProps } from 'react';
import { partOnUse, preloaded } from '../../app/lazy';

// The zoom (and the shared pan and zoom it uses) loads apart from the start page, and early.
const ZoomPicture = partOnUse(
  preloaded(async () => ({ default: (await import('./ZoomPicture')).ZoomPicture })),
);

/**
 * A page of a Photos sheet (an expense's or a scan's) that zooms in place. The plain picture
 * shows while the zoom's code loads.
 */
export function Zoomable(props: ComponentProps<typeof ZoomPicture>) {
  return (
    <Suspense fallback={<img src={props.url} alt={props.alt} />}>
      <ZoomPicture {...props} />
    </Suspense>
  );
}
