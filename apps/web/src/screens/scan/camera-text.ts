import { trackTravel, CAPTURE_CONFIG } from '@balance/receipt-reader';
import type { CameraPiece } from '../../features/scan/camera/preview';
import type { ScannerView } from '../../features/scan/camera/useCameraScanner';
import { t } from '../../i18n';

/*
 * What the receipt camera (`CameraView`) says, and how its list of photos changes. Plain
 * functions of the scanner state, so the view stays a layout.
 */

const c = t.scan.camera;

type Guidance = NonNullable<ScannerView['guidance']>;

/** True when the paper sits well in the picture for the current guidance. */
export function framingOk(g: ScannerView['guidance']): boolean {
  return g === null || g === 'hold' || g === 'pan';
}

function sweepGuidance(scanner: ScannerView, g: Guidance): string {
  const { phase, lost, pace } = scanner.sweep;
  if (phase === 'finishing') return c.sweep.finishing;
  if (phase === 'ready') return framingOk(g) ? c.sweep.ready : c.guidance[g];
  if (lost) return c.sweep.lost;
  if (pace === 'slower') return c.sweep.slower;
  return framingOk(g) || g === 'still' ? c.sweep.going : c.guidance[g];
}

/** The guidance line under the live view. */
export function guidanceText(scanner: ScannerView, sweeping: boolean, auto: boolean): string {
  const g = scanner.guidance;
  if (scanner.status === 'paused') return c.paused;
  if (scanner.status === 'starting' || g === null) return c.starting;
  if (sweeping) return sweepGuidance(scanner, g);
  return !auto && g === 'hold' ? c.manual : c.guidance[g];
}

/** A stable code for the guidance line, for tests and styles. */
export function guidanceCode(scanner: ScannerView, sweeping: boolean): string {
  if (!sweeping) return scanner.guidance ?? '';
  const { phase, lost, pace } = scanner.sweep;
  if (phase !== 'recording') return `sweep-${phase}`;
  return lost ? 'sweep-lost' : `sweep-${pace}`;
}

/** What a screen reader hears after a photo. */
export function eventText(event: ScannerView['event']): string {
  if (event === null) return '';
  if (event.kind === 'failed') return c.stillFailed;
  return event.retake ? c.retaken(event.n) : c.taken(event.n);
}

/** The travel from one photo to the next, measured again after a change of the list. */
function linkAdvance(before: CameraPiece | undefined, piece: CameraPiece): number | null {
  if (before?.profile == null || piece.profile === null) return null;
  const match = trackTravel(before.profile, piece.profile, null, CAPTURE_CONFIG);
  return match === null ? null : match.shift / piece.profile.rows;
}

/** The list with one photo taken again, and the travel to the photo after it measured again. */
export function replacePiece(
  list: readonly CameraPiece[],
  index: number,
  piece: CameraPiece,
): CameraPiece[] {
  const next = list.map((p, i) => (i === index ? piece : p));
  const after = next[index + 1];
  if (after !== undefined) next[index + 1] = { ...after, advance: linkAdvance(piece, after) };
  return next;
}

/** The list with the photos of a sweep added, the first one linked to the last photo before. */
export function appendPieces(
  list: readonly CameraPiece[],
  added: readonly CameraPiece[],
): CameraPiece[] {
  const joined = [...added];
  const first = joined[0];
  if (first !== undefined && list.length > 0) {
    joined[0] = { ...first, advance: linkAdvance(list[list.length - 1], first) };
  }
  return [...list, ...joined];
}

/** The list without one photo, the photo after it linked to the one before. */
export function removePiece(list: readonly CameraPiece[], index: number): CameraPiece[] {
  const next = list.filter((_, i) => i !== index);
  const after = next[index];
  if (after !== undefined) {
    next[index] = { ...after, advance: index === 0 ? null : linkAdvance(next[index - 1], after) };
  }
  return next;
}
