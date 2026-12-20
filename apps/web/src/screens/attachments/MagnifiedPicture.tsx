import { Magnifier, type MagnifierBox } from '../../components/Magnifier';
import type { PageLine } from '../../features/attachments/pdf-lines';

interface Props {
  url: string;
  /** In its own units. */
  width: number;
  height: number;
  /** Printed lines of a PDF page, as shares of the page. */
  lines?: readonly PageLine[] | undefined;
  /** The part shown when the viewer pans and zooms; all by default. */
  view?: MagnifierBox | undefined;
  alt: string;
  className?: string;
}

/** A picture with the magnifier under the mouse; over a PDF line the lens shows the whole line. */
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
      view={props.view}
      lines={lines}
      label={props.alt}
      className={props.className}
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
