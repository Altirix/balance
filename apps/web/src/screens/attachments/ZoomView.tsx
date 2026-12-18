import { useId, useMemo, useRef, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useModal } from '../../components/useModal';
import { WHEEL_ZOOM_STEP, ZOOM_STEP, clampView } from '../../features/receipt-pictures/viewer';
import { t } from '../../i18n';
import { ZoomButtons } from '../receipt-pictures/ViewerParts';
import { usePanZoom } from '../receipt-pictures/useViewer';
import '../../styles/receipt-pictures.css';

/** Width of the view in its own units, whatever size the picture was drawn at. */
const VIEW_UNITS = 1000;

/** The picture in view: its URL, size in pixels and what it shows. */
export interface ZoomPicture {
  url: string;
  width: number;
  height: number;
  alt: string;
}

interface Props {
  title: string;
  /** Null while the picture loads or when it cannot show; `status` then says why. */
  picture: ZoomPicture | null;
  status: string;
  /** "Page 2 of 34" or "1 of 3"; null when there is only the one picture. */
  counter: string | null;
  back: boolean;
  forward: boolean;
  onTurn: (step: -1 | 1) => void;
  onClose: () => void;
}

/**
 * A photo or a page of a PDF attachment over the whole screen, to read its small print without
 * downloading it. Pinch, the wheel, a double tap, the buttons or + and - zoom; a drag or the
 * arrow keys pan. Uses the pan and zoom of the receipt viewer and its look (dark, full screen).
 */
export function ZoomView(props: Props) {
  const { picture, onTurn } = props;
  const titleId = useId();
  const modal = useModal(props.onClose, false);
  const bodyRef = useRef<HTMLDivElement>(null);
  // The view is in units of a fixed width, so a sharper drawing of the same page keeps the zoom.
  const aspect = picture === null ? 0 : picture.height / picture.width;
  const content = useMemo(
    () => (aspect > 0 ? { width: VIEW_UNITS, height: VIEW_UNITS * aspect } : null),
    [aspect],
  );
  // A new page, or the first picture of one, starts fitted.
  const panZoom = usePanZoom(content, `${props.counter ?? ''}:${aspect > 0}`, bodyRef);
  const { view, zoom, pan, fit, fitted } = panZoom;

  const turn = (step: -1 | 1) => {
    if (step < 0 ? props.back : props.forward) onTurn(step);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' || event.key === 'Tab') return modal.onKeyDown(event);
    if ((event.target as Element).tagName === 'BUTTON') return;
    const step = view === null ? 0 : view.w / 8;
    const keys: Record<string, () => void> = {
      '+': () => zoom(ZOOM_STEP),
      '=': () => zoom(ZOOM_STEP),
      '-': () => zoom(1 / ZOOM_STEP),
      '0': fit,
      ArrowLeft: () => (fitted ? turn(-1) : pan(-step, 0)),
      ArrowRight: () => (fitted ? turn(1) : pan(step, 0)),
      ArrowUp: () => pan(0, -step),
      ArrowDown: () => pan(0, step),
      PageUp: () => turn(-1),
      PageDown: () => turn(1),
    };
    const action = keys[event.key];
    if (action === undefined) return;
    event.preventDefault();
    action();
  };

  const vb = view === null || content === null ? null : clampView(view, content);
  // On the body, over the Photos sheet (also on the body) that opened it.
  return createPortal(
    <div className="receipt-viewer" role="presentation" onKeyDown={onKeyDown}>
      <div
        className="receipt-viewer__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={modal.rootRef}
        data-testid="zoom-view"
      >
        <div className="receipt-viewer__bar">
          <h2 id={titleId} className="receipt-viewer__title">
            {props.title}
          </h2>
          <button
            type="button"
            className="receipt-viewer__button"
            ref={modal.keepRef}
            onClick={props.onClose}
          >
            {t.common.close}
          </button>
        </div>
        <div
          className="receipt-viewer__body"
          ref={bodyRef}
          tabIndex={0}
          aria-label={picture?.alt ?? props.status}
          {...panZoom.pointers}
          onPointerCancel={panZoom.pointers.onPointerUp}
          onWheel={(event) => zoom(event.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP)}
          onDoubleClick={() => (fitted ? zoom(ZOOM_STEP * ZOOM_STEP) : fit())}
        >
          {picture === null || vb === null || content === null ? (
            <p className="receipt-viewer__status" role="status">
              {props.status}
            </p>
          ) : (
            <svg
              className="receipt-viewer__svg"
              viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
              preserveAspectRatio="xMidYMid meet"
              role="img"
              aria-label={picture.alt}
              data-testid="zoom-view-svg"
            >
              <image
                href={picture.url}
                x={0}
                y={0}
                width={content.width}
                height={content.height}
                preserveAspectRatio="none"
              />
            </svg>
          )}
        </div>
        <ZoomButtons zoom={zoom} fit={fit} />
        {props.counter === null ? null : (
          <ZoomNav counter={props.counter} back={props.back} forward={props.forward} turn={turn} />
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Previous, "Page 2 of 34", and Next. */
function ZoomNav(props: {
  counter: string;
  back: boolean;
  forward: boolean;
  turn: (step: -1 | 1) => void;
}) {
  return (
    <div className="receipt-viewer__nav">
      <button
        type="button"
        className="receipt-viewer__button"
        disabled={!props.back}
        onClick={() => props.turn(-1)}
      >
        {t.attachments.viewer.previous}
      </button>
      <p className="receipt-viewer__counter" aria-live="polite">
        {props.counter}
      </p>
      <button
        type="button"
        className="receipt-viewer__button"
        disabled={!props.forward}
        onClick={() => props.turn(1)}
      >
        {t.common.next}
      </button>
    </div>
  );
}
