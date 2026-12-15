import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { encode } from 'uqr';
import { formatSignInCode, normalizeSignInCode } from '@balance/schema';
import { ActionRow, Card, Row, Rows } from '../../components/Card';
import { CopyIcon, RepeatIcon } from '../../components/icons';
import {
  accountProblem,
  approveDeviceCode,
  peekDeviceCode,
  type OfferedCode,
} from '../../features/account/account';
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

/**
 * "Show a code" (D52): a one-use 8-character code as a QR code and as text to type, with the time
 * left. A device code waits until a signed-in device approves it; then this device is signed in
 * and the account screen turns to the signed-in view.
 */
export function ShowCode({ make, title, hint, switchLabel, onSwitch }: ShowCodeProps) {
  const d = t.account.device;
  const [offered, setOffered] = useState<OfferedCode | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    setBusy(true);
    setProblem(null);
    void (async () => {
      try {
        const next = await make();
        if (stop.signal.aborted) return;
        setOffered(next);
        setBusy(false);
        await next.wait?.(stop.signal);
      } catch (error) {
        if (stop.signal.aborted) return;
        setProblem(problemText(accountProblem(error)));
        setBusy(false);
      }
    })();
    return () => stop.abort();
  }, [make, round]);

  const left = useSecondsLeft(offered?.until ?? null);
  const { state, copy } = useCopy();
  const waiting = offered?.wait !== undefined && left > 0;
  return (
    <>
      <Notice tone="error" role="alert">
        {problem}
      </Notice>
      {offered === null ? null : (
        <Card id="code-title" title={title} className="account-code">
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
                  onClick={() => setRound((r) => r + 1)}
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

/** Seconds left until `until` (ms since epoch), updated each second. 0 once it has passed. */
function useSecondsLeft(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  return until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
}

/**
 * A QR code as one SVG path, with the standard 4-module quiet zone. Made on this device: the link
 * never goes to a QR service. Dark modules on a light square, whatever the theme, so every camera
 * can read it.
 */
function QrCode({ value, label }: { value: string; label: string }) {
  const { size, path } = useMemo(() => {
    const qr = encode(value, { ecc: 'M', border: 4 });
    const modules = qr.data.flatMap((row, y) =>
      row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')),
    );
    return { size: qr.size, path: modules.join('') };
  }, [value]);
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
  const found = useCallback((value: string) => setWrong(!onLink(value)), [onLink]);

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

function detectorClass(): DetectorClass | null {
  const found = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  return found !== undefined && navigator.mediaDevices?.getUserMedia !== undefined ? found : null;
}

/**
 * Reads a QR code with the camera, where the browser offers BarcodeDetector. The picture stays on
 * this device. Elsewhere it says so, and the person uses the camera app or pastes.
 */
function CameraScanner({ onFound }: { onFound: (text: string) => void }) {
  const s = t.account.scan;
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(() => detectorClass() === null);

  useEffect(() => {
    const Found = detectorClass();
    if (Found === null) return;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let stopped = false;
    const detector = new Found({ formats: ['qr_code'] });
    const look = (el: HTMLVideoElement) =>
      void detector
        .detect(el)
        .then((codes) => {
          if (codes[0] !== undefined && !stopped) onFound(codes[0].rawValue);
        })
        .catch(() => undefined);
    void navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(async (media) => {
        stream = media;
        if (stopped || video.current === null) return;
        video.current.srcObject = media;
        await video.current.play();
        timer = setInterval(() => video.current !== null && look(video.current), SCAN_EVERY_MS);
      })
      .catch(() => setFailed(true));
    return () => {
      stopped = true;
      if (timer !== null) clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [onFound]);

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
 * device gave, so the person checks it is the device in their hand.
 */
export function ApproveDevice({ code, onDone }: ApproveDeviceProps) {
  const a = t.account.approve;
  const [label, setLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const failed = (err: unknown) => setError(approveError(err));

  useEffect(() => {
    peekDeviceCode(code)
      .then((info) => setLabel(info.label))
      .catch((err: unknown) => setError(approveError(err)));
  }, [code]);

  async function approve() {
    setBusy(true);
    setError(null);
    try {
      await approveDeviceCode(code);
      onDone(a.done(label ?? ''));
    } catch (err) {
      failed(err);
      setBusy(false);
    }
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
          onClick={() => void approve()}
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
