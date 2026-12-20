import { CheckIcon } from './icons';
import '../styles/tick.css';

/**
 * A round tick: an empty ring, filled with the accent and a check when on (boards
 * ScanItemsAssign, ScanItemsChargeSome). It only shows the state: the row, or an unseen input
 * just before it, is what takes the tap.
 */
export function Tick({ on }: { on: boolean }) {
  return (
    <span className="tick" data-on={on} aria-hidden="true">
      {on ? <CheckIcon className="icon" /> : null}
    </span>
  );
}
