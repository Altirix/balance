/*
 * One look at the camera picture (02 Architecture 13.3): everything the guidance needs, from the
 * small RGBA picture and, when the app has it, a full size square from its middle for sharpness.
 * The analyzer keeps its buffers between looks, so a look a few times a second makes no garbage
 * beyond small arrays. Pure apart from those buffers: the same pictures give the same result.
 */

import type { GreyImage } from '../text/image';
import { CAPTURE_CONFIG, type CaptureConfig } from './config';
import {
  exposure,
  frameMotion,
  greyInto,
  motionThumb,
  paperView,
  sharpness,
  type PaperView,
  type RgbaFrame,
} from './frame';
import { rowProfile, type RowProfile } from './travel';

/** What one look found. */
export interface FrameAnalysis {
  readonly width: number;
  readonly height: number;
  readonly paper: PaperView | null;
  /** See `sharpness`. Null when there was too little contrast to judge. */
  readonly sharpness: number | null;
  /** Mean grey change since the last look, or null on the first look. */
  readonly motion: number | null;
  /** Grey level a tenth of the picture is brighter than. */
  readonly brightness: number;
  readonly glare: number;
  readonly cover: number;
  /**
   * The row profile of the picture. Its buffer is reused by the next look: copy it
   * (`copyProfile`) to keep it.
   */
  readonly profile: RowProfile;
}

export interface FrameAnalyzer {
  /** Looks at a picture. `detail` is a full size crop for sharpness; else the picture is used. */
  analyze(frame: RgbaFrame, detail?: RgbaFrame | null): FrameAnalysis;
  /** Forgets the last look (after a pause), so the next one has no motion. */
  reset(): void;
}

/** A new analyzer with its own buffers. */
export function createFrameAnalyzer(config: CaptureConfig = CAPTURE_CONFIG): FrameAnalyzer {
  let grey: Uint8Array | undefined;
  let detailGrey: Uint8Array | undefined;
  let thumb: Float32Array | undefined;
  let previous: Float32Array | undefined;
  let profile: Float32Array | undefined;
  let hasPrevious = false;
  return {
    analyze(frame, detail) {
      const image: GreyImage = greyInto(frame, grey);
      grey = image.data;
      const paper = paperView(frame, config);
      const exp = exposure(frame, image, paper, config);
      let sharp: number | null;
      if (detail !== undefined && detail !== null) {
        const d = greyInto(detail, detailGrey);
        detailGrey = d.data;
        sharp = sharpness(d, config);
      } else {
        sharp = sharpness(image, config);
      }
      const current = motionThumb(image, config.motionThumbWidth, thumb);
      const motion = hasPrevious && previous !== undefined ? frameMotion(current, previous) : null;
      // Swap the two thumb buffers: this look is the previous one of the next.
      thumb = previous !== undefined && previous.length === current.length ? previous : undefined;
      previous = current;
      hasPrevious = true;
      const rows = rowProfile(image, paper?.edges ?? null, config, profile);
      profile = rows.data;
      return {
        width: frame.width,
        height: frame.height,
        paper,
        sharpness: sharp,
        motion,
        brightness: exp.brightness,
        glare: exp.glare,
        cover: exp.cover,
        profile: rows,
      };
    },
    reset() {
      hasPrevious = false;
    },
  };
}
