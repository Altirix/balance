import { useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { encode } from 'uqr';
import { formatSignInCode, normalizeSignInCode } from '@balance/schema';
import { ActionRow, Card, Row, Rows } from '../../components/Card';
import { CopyIcon, RepeatIcon } from '../../components/icons';
import {
  accountProblem,
  approveDeviceCode,
  peekDeviceCode,
  type DeviceClaim,
  type OfferedCode,
} from '../../features/account/account';
import { useAsyncEffect, useTask } from '../../features/layout/task';
import { t } from '../../i18n';
import { problemText, useCopy } from './parts';
import { Notice } from '../../components/Notice';

interface ShowCodeProps {
  /** Offers a new code: a pairing code (signed in) or a device code (signed out). */
  make: () => Promise<OfferedCode>;
  title: string;
  /** Under the card: where to scan or type it. */
  hint: string;
  switchLabel: string;
  onSwitch: () => void;
}

/** The digits both devices show once a device code is approved (Fable review, A3). */
function DeviceCheckCard(props: { title: string; check: string; children: ReactNode }) {
  const { title, check, children } = props;
  return (
    <>
      <Card id="check-title" title={title} className="account-code split-card--roomy-top">
        <p className="account-code__code" translate="no">
          {check}
        </p>
      </Card>
      <div className="account__foot">{children}</div>
    </>
  );
}

interface ConfirmCheckProps {
  check: string;
  busy: boolean;
  onSame: () => void;
  onDiffer: () => void;
}

/** The new device asks whether its check matches the approving device's (Fable review, A3). */
function ConfirmCheck({ check, busy, onSame, onDiffer }: ConfirmCheckProps) {
  const c = t.account.check;
  return (
    <DeviceCheckCard title={c.heading} check={check}>
      <button type="button" className="button" disabled={busy} onClick={onSame}>
        {c.same}
      </button>
      <button type="button" className="button button--secondary" disabled={busy} onClick={onDiffer}>
        {c.differ}
      </button>
    </DeviceCheckCard>
  );
}

/**
 * The code that "Show a code" offers: a new one on open and on each `newCode`. A device code then
 * waits for its approval, and its claim waits for the person's answer on the check.
 */
function useOfferedCode(make: () => Promise<OfferedCode>) {
  const [offered, setOffered] = useState<OfferedCode | null>(null);
  const [claim, setClaim] = useState<DeviceClaim | null>(null);
  // Said once the person answered that the checks differ.
  const [note, setNote] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const offering = useTask((error) => problemText(accountProblem(error)));
  const failed = (error: unknown) => offering.fail(problemText(accountProblem(error)));

  useAsyncEffect(
    (signal) =>
      offering.run(async () => {
        const next = await make();
        if (signal.aborted) return;
        setOffered(next);
        next
          .wait?.(signal)
          .then((approved) => signal.aborted || setClaim(approved))
          .catch((error: unknown) => signal.aborted || failed(error));
      }),
    [make, round],
  );

  const newCode = () => setRound((r) => r + 1);
  const answer = (same: boolean) =>
    offering.run(async () => {
      if (claim === null) return;
      if (same) return claim.confirm();
      await claim.decline();
      setClaim(null);
      setNote(t.account.check.declined);
      newCode();
    });
  return { offered, claim, note, offering, newCode, answer };
}

/**
 * "Show a code" (D52): a one-use 8-character code as a QR code and as text to type, with the time
 * left. A device code waits until a signed-in device approves it; then the person checks that
 * both screens show the same digits. Only then is this device signed in, and the account screen
 * turns to the signed-in view. If they differ, the session ends and a new code shows.
 */
export function ShowCode({ make, title, hint, switchLabel, onSwitch }: ShowCodeProps) {
  const d = t.account.device;
  const { offered, claim, note, offering, newCode, answer } = useOfferedCode(make);
  const { busy, problem } = offering;

  const left = useSecondsLeft(offered?.until ?? null);
  const { state, copy } = useCopy();
  const waiting = offered?.wait !== undefined && left > 0;

  if (claim !== null) {
    return (
      <>
        <Notice tone="error" role="alert">
          {problem}
        </Notice>
        <ConfirmCheck
          check={claim.check}
          busy={busy}
          onSame={() => answer(true)}
          onDiffer={() => answer(false)}
        />
      </>
    );
  }

  return (
    <>
      <Notice tone="error" role="alert">
        {problem}
      </Notice>
      <Notice tone="info">{note}</Notice>
      {offered === null ? null : (
        <Card id="code-title" title={title} className="account-code split-card--roomy-top">
          {left > 0 ? <QrCode value={offered.link} label={d.qrLabel} /> : null}
          <p className="account-code__code" translate="no">
            {formatSignInCode(offered.code)}
          </p>
          <p role="status" className="field__hint">
            {left > 0
              ? d.left(`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`)
              : d.expired}
          </p>
          <Rows>
            {waiting ? <li className="split-line account-waiting">{d.waiting}</li> : null}
            {offered.wait === undefined && left > 0 ? (
              <li className="split-line">
                <ActionRow
                  Icon={CopyIcon}
                  label={state === 'copied' ? d.copied : d.copy}
                  sub={state === 'failed' ? d.copyFailed : undefined}
                  End={null}
                  onClick={() => copy(formatSignInCode(offered.code))}
                />
              </li>
            ) : null}
            {waiting ? null : (
              <li className="split-line">
                <ActionRow
                  Icon={RepeatIcon}
                  label={d.newCode}
                  End={null}
                  disabled={busy}
                  onClick={newCode}
                />
              </li>
            )}
          </Rows>
        </Card>
      )}
      <p className="field__hint">{hint}</p>
      <div className="account__foot">
        <button type="button" className="button button--secondary" onClick={onSwitch}>
          {switchLabel}
        </button>
      </div>
    </>
  );
}

/** A tick each second while a screen listens: the time left is read again on each. */
let ticks = 0;

function everySecond(listener: () => void): () => void {
  const timer = setInterval(() => {
    ticks += 1;
    listener();
  }, 1000);
  return () => clearInterval(timer);
}

/** Seconds left until `until` (ms since epoch), updated each second. 0 once it has passed. */
function useSecondsLeft(until: number | null): number {
  useSyncExternalStore(everySecond, () => ticks);
  return until === null ? 0 : Math.max(0, Math.ceil((until - Date.now()) / 1000));
}

/** The QR picture of the last link drawn: the code card draws again each second. */
let drawn: { value: string; size: number; path: string } | null = null;

function qrPicture(value: string): { size: number; path: string } {
  if (drawn?.value === value) return drawn;
  const qr = encode(value, { ecc: 'M', border: 4 });
  const modules = qr.data.flatMap((row, y) =>
    row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')),
  );
  drawn = { value, size: qr.size, path: modules.join('') };
  return drawn;
}

/**
 * A QR code as one SVG path, with the standard 4-module quiet zone. Made on this device: the link
 * never goes to a QR service. Dark modules on a light square, whatever the theme, so every camera
 * can read it.
 */
function QrCode({ value, label }: { value: string; label: string }) {
  const { size, path } = qrPicture(value);
  return (
    <svg
      className="qr-code"
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

interface ScanCodeProps {
  /** Reads a scanned link or a typed code. Returns false when it is not a code for this screen. */
  onLink: (text: string) => boolean;
  onShowInstead: () => void;
}

/** "Scan a code" (D52): the camera where the browser can read QR codes, or the code typed. */
export function ScanCode({ onLink, onShowInstead }: ScanCodeProps) {
  const s = t.account.scan;
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState(false);
  const found = (value: string) => setWrong(!onLink(value));

  // A whole code goes on by itself; Enter tries whatever is typed.
  function change(value: string) {
    setText(value);
    setWrong(false);
    if (normalizeSignInCode(value) !== null) found(value);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    found(text);
  }

  return (
    <>
      <p className="field__hint">{s.hint}</p>
      <CameraScanner onFound={found} />
      <form onSubmit={submit} noValidate>
        <Card id="scan-title" title={s.typeIt}>
          <Rows>
            <Row className="details-card__row" label={<label htmlFor="scan-code">{s.code}</label>}>
              <input
                id="scan-code"
                className="details-card__input"
                value={text}
                placeholder={s.placeholder}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                enterKeyHint="go"
                onChange={(e) => change(e.target.value)}
                aria-invalid={wrong}
                aria-describedby={wrong ? 'scan-wrong' : undefined}
              />
            </Row>
          </Rows>
        </Card>
      </form>
      {wrong ? (
        <p id="scan-wrong" role="alert" className="field__error">
          {s.wrongCode}
        </p>
      ) : null}
      <div className="account__foot">
        <button type="button" className="button button--secondary" onClick={onShowInstead}>
          {t.account.device.showInstead}
        </button>
      </div>
    </>
  );
}

/** The part of the browser's BarcodeDetector that the scanner uses. Not in every browser. */
type DetectorClass = new (options: { formats: string[] }) => {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
};

/** Milliseconds between two looks at the camera picture. */
const SCAN_EVERY_MS = 400;

/** True for a class: the browser's BarcodeDetector, where it has one. */
function isDetectorClass(value: unknown): value is DetectorClass {
  return typeof value === 'function';
}

function detectorClass(): DetectorClass | null {
  const found: unknown = Reflect.get(globalThis, 'BarcodeDetector');
  return isDetectorClass(found) && navigator.mediaDevices?.getUserMedia !== undefined
    ? found
    : null;
}

/**
 * Reads a QR code with the camera, where the browser offers BarcodeDetector. The picture stays on
 * this device. Elsewhere it says so, and the person uses the camera app or pastes. The camera
 * starts once, when the scanner shows, and stops when it goes.
 */
function CameraScanner({ onFound }: { onFound: (text: string) => void }) {
  const s = t.account.scan;
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(() => detectorClass() === null);
  // The latest handler, so a new one from the screen does not start the camera again.
  const found = useRef(onFound);
  found.current = onFound;

  useAsyncEffect(async (signal) => {
    const Found = detectorClass();
    if (Found === null) return;
    const detector = new Found({ formats: ['qr_code'] });
    const look = (el: HTMLVideoElement) => {
      detector
        .detect(el)
        .then((codes) => {
          if (codes[0] !== undefined && !signal.aborted) found.current(codes[0].rawValue);
        })
        .catch(() => undefined);
    };
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      const stop = () => media.getTracks().forEach((track) => track.stop());
      // Gone before the camera answered: let it go at once.
      if (signal.aborted) return stop();
      signal.addEventListener('abort', stop);
      const el = video.current;
      if (el === null) return;
      el.srcObject = media;
      await el.play();
      const timer = setInterval(() => look(el), SCAN_EVERY_MS);
      signal.addEventListener('abort', () => clearInterval(timer));
    } catch {
      setFailed(true);
    }
  }, []);

  if (failed) return <p className="notice notice--info">{s.noCamera}</p>;
  return (
    <div className="account-camera">
      <video ref={video} className="account-camera__video" muted playsInline />
      <p className="account-camera__status">{s.looking}</p>
    </div>
  );
}

/** A wrong or used code reads as gone: the new device makes another. */
function approveError(err: unknown): string {
  const problem = accountProblem(err);
  return problem === 'code' ? t.account.approve.gone : problemText(problem);
}

interface ApproveDeviceProps {
  code: string;
  /** Approved, refused, or gone: back to the account. `message` says what happened. */
  onDone: (message: string | null) => void;
}

/**
 * A signed-in device approves a new device (D52). It shows the code and the name the new
 * device gave itself (unchecked), so the person checks it is the device in their hand. Once
 * approved, it shows the check digits that the new device must show too (Fable review, A3).
 */
export function ApproveDevice({ code, onDone }: ApproveDeviceProps) {
  const a = t.account.approve;
  // The name the new device gave, or why it cannot be read.
  const [peek, setPeek] = useState<{ label: string | null; error: string | null }>({
    label: null,
    error: null,
  });
  const [check, setCheck] = useState<string | null>(null);
  const approving = useTask(approveError);
  const { label } = peek;
  const error = approving.problem ?? peek.error;
  // Once approved, the account shows again: the button stays off meanwhile.
  const busy = approving.busy || approving.state.kind === 'done';

  useAsyncEffect(async () => {
    try {
      const info = await peekDeviceCode(code);
      setPeek({ label: info.label, error: null });
    } catch (err) {
      setPeek({ label: null, error: approveError(err) });
    }
  }, [code]);

  const approve = () =>
    approving.run(async () => {
      setCheck(await approveDeviceCode(code));
    });

  if (check !== null) {
    return (
      <DeviceCheckCard title={t.account.check.approved} check={check}>
        <button type="button" className="button" onClick={() => onDone(a.done(label ?? ''))}>
          {t.common.done}
        </button>
      </DeviceCheckCard>
    );
  }

  return (
    <>
      <Card id="approve-title" title={a.heading}>
        <Rows>
          <Row label={a.code}>
            <span className="account-match__code" translate="no">
              {formatSignInCode(code)}
            </span>
          </Row>
          <Row label={a.device}>{label}</Row>
        </Rows>
      </Card>
      <p className="field__hint">{a.check}</p>
      <Notice tone="error" role="alert">
        {error}
      </Notice>
      <div className="account__foot">
        <button
          type="button"
          className="button"
          disabled={busy || label === null}
          onClick={approve}
        >
          {a.yes}
        </button>
        <button type="button" className="button button--secondary" onClick={() => onDone(null)}>
          {a.no}
        </button>
      </div>
    </>
  );
}
