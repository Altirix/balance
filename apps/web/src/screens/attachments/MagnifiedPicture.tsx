import { Magnifier, type MagnifierBox } from '../../components/Magnifier';
import type { PageLine } from '../../features/attachments/pdf-lines';

interface Props {
  url: string;
  /** Size the picture is drawn at, in its own units. */
  width: number;
  height: number;
  /** Printed lines of a PDF page, as shares of the page; none for a photo. */
  lines?: readonly PageLine[] | undefined;
  /** The part shown, when the viewer pans and zooms. Default: all of it. */
  view?: MagnifierBox | undefined;
  alt: string;
  className?: string;
}

/**
 * A photo or a page of a PDF attachment with the shared magnifying glass under the mouse (the
 * Photos sheet and the full-screen view). Over a printed line of a PDF the lens shows the whole
 * line. Touch sees the plain picture.
 */
export function MagnifiedPicture(props: Props) {
  const { width, height } = props;
  const lines = (props.lines ?? []).map((l) => ({
    x: l.x * width,
    y: l.y * height,
    w: l.w * width,
    h: l.h * height,
  }));
  return (
    <Magnifier
      width={width}
      height={height}
      {...(props.view === undefined ? {} : { view: props.view })}
      lines={lines}
      label={props.alt}
      {...(props.className === undefined ? {} : { className: props.className })}
    >
      <image
        href={props.url}
        x={0}
        y={0}
        width={width}
        height={height}
        preserveAspectRatio="none"
      />
    </Magnifier>
  );
}
