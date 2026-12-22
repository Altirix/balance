import type { ComponentType } from 'react';
import '../styles/drop-area.css';

/**
 * Where files go on a computer (board DesktopScanPanel): a dashed box that says what to drop, and
 * a button that opens the file picker. The drop itself lands anywhere on the window
 * (features/data-file/DropFiles).
 */
export function DropArea(props: {
  Icon: ComponentType<{ className?: string }>;
  title: string;
  sub: string;
  button: string;
  onChoose: () => void;
}) {
  const { Icon } = props;
  return (
    <div className="drop-area">
      <Icon className="icon drop-area__icon" />
      <p className="drop-area__title">{props.title}</p>
      <p className="text-meta drop-area__sub">{props.sub}</p>
      <button type="button" className="button" onClick={props.onChoose}>
        {props.button}
      </button>
    </div>
  );
}
