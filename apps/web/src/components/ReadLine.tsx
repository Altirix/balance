import type { KeyboardEvent, SVGProps } from 'react';
import type { MagnifierBox } from './Magnifier';
import '../styles/read-line.css';

/** An SVG shape as a button: Enter and Space press it too. */
export function svgButton(label: string, onPress: () => void) {
  return {
    role: 'button',
    tabIndex: 0,
    'aria-label': label,
    onClick: onPress,
    onKeyDown: (event: KeyboardEvent<SVGElement>) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      onPress();
    },
  };
}

type ReadLineProps = Omit<
  SVGProps<SVGRectElement>,
  'x' | 'y' | 'width' | 'height' | 'className'
> & {
  box: MagnifierBox;
  /**
   * `hover`: the item under the pointer, here or in its list; `open`: the open item's place
   * shown, filled; `place`: its other places, dashed.
   */
  state?: 'hover' | 'open' | 'place' | null;
};

/**
 * A line the reader read, outlined over the receipt's picture (the receipt beside the scanned
 * items, the receipt viewer). Pass `svgButton(...)` to make it open its item.
 */
export function ReadLine({ box, state = null, ...rest }: ReadLineProps) {
  return (
    <rect
      className={state === null ? 'read-line' : `read-line read-line--${state}`}
      x={box.x}
      y={box.y}
      width={box.w}
      height={box.h}
      {...rest}
    />
  );
}
