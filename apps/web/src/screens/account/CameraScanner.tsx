import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';

/** The part of the browser's BarcodeDetector that this scanner uses. Not in every browser. */
interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
type DetectorClass = new (options: { formats: string[] }) => Detector;

/** Milliseconds between two looks at the camera picture. */
const SCAN_EVERY_MS = 400;

function detectorClass(): DetectorClass | null {
  const found = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  return found !== undefined && navigator.mediaDevices?.getUserMedia !== undefined ? found : null;
}

/**
 * Reads a QR code with the camera (D52), where the browser offers BarcodeDetector. The picture
 * stays on this device. Elsewhere it says so, and the person uses the camera app or pastes.
 */
export function CameraScanner({ onFound }: { onFound: (text: string) => void }) {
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
    void navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(async (media) => {
        stream = media;
        if (stopped || video.current === null) return;
        video.current.srcObject = media;
        await video.current.play();
        timer = setInterval(() => {
          if (video.current === null) return;
          void detector
            .detect(video.current)
            .then((codes) => {
              const first = codes[0];
              if (first !== undefined && !stopped) onFound(first.rawValue);
            })
            .catch(() => undefined);
        }, SCAN_EVERY_MS);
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
