import { useId, useMemo, useRef, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useModal } from '../../components/useModal';
import { WHEEL_ZOOM_STEP, ZOOM_STEP, clampView } from '../../features/receipt-pictures/viewer';
import { t } from '../../i18n';
import { usePanZoom } from '../receipt-pictures/useViewer';
import '../../styles/zoom-view.css';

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
 * arrow keys pan. Uses the pan and zoom of the receipt viewer; a rounded panel over a dimmed
 * page, in the theme's colours, with the controls centred under the picture.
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
    <div className="zoom-view" role="presentation" onKeyDown={onKeyDown}>
      <div
        className="zoom-view__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={modal.rootRef}
        data-testid="zoom-view"
      >
        <div className="zoom-view__bar">
          <h2 id={titleId} className="zoom-view__title">
            {props.title}
          </h2>
          <button
            type="button"
            className="card-button zoom-view__button"
            ref={modal.keepRef}
            onClick={props.onClose}
          >
            {t.common.close}
          </button>
        </div>
        <div
          className="zoom-view__body"
          ref={bodyRef}
          tabIndex={0}
          aria-label={picture?.alt ?? props.status}
          {...panZoom.pointers}
          onPointerCancel={panZoom.pointers.onPointerUp}
          onWheel={(event) => zoom(event.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP)}
          onDoubleClick={() => (fitted ? zoom(ZOOM_STEP * ZOOM_STEP) : fit())}
        >
          {picture === null || vb === null || content === null ? (
            <p className="zoom-view__status" role="status">
              {props.status}
            </p>
          ) : (
            <svg
              className="zoom-view__svg"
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
        <ZoomControls
          zoom={zoom}
          fit={fit}
          counter={props.counter}
          back={props.back}
          forward={props.forward}
          turn={turn}
        />
      </div>
    </div>,
    document.body,
  );
}

/** Zoom out, Fit and Zoom in, then Previous, "Page 2 of 34" and Next, centred. */
function ZoomControls(props: {
  zoom: (factor: number) => void;
  fit: () => void;
  counter: string | null;
  back: boolean;
  forward: boolean;
  turn: (step: -1 | 1) => void;
}) {
  const v = t.pictures.viewer;
  const button = (label: string, onClick: () => void, disabled = false) => (
    <button
      type="button"
      className="card-button zoom-view__button"
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </button>
  );
  return (
    <div className="zoom-view__controls">
      <div className="zoom-view__row">
        {button(v.zoomOut, () => props.zoom(1 / ZOOM_STEP))}
        {button(v.zoomReset, props.fit)}
        {button(v.zoomIn, () => props.zoom(ZOOM_STEP))}
      </div>
      {props.counter === null ? null : (
        <div className="zoom-view__row">
          {button(t.attachments.viewer.previous, () => props.turn(-1), !props.back)}
          <p className="zoom-view__counter" aria-live="polite">
            {props.counter}
          </p>
          {button(t.common.next, () => props.turn(1), !props.forward)}
        </div>
      )}
    </div>
  );
}
