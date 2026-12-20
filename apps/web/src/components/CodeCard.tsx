import type { ReactNode } from 'react';
import { encode } from 'uqr';
import { Card } from './Card';
import '../styles/account.css';

interface CodeCardProps {
  id: string;
  title: string;
  /** The code or the check digits, in large mono type; never translated. */
  code?: string;
  /** A link to show as a QR code above the code, and the picture's accessible name. */
  qr?: { link: string; label: string };
  /** Shown under the code: how long it lasts, its rows. */
  children?: ReactNode;
}

/**
 * A code to read out, type or scan on another device, in a card (boards AccountDeviceCode,
 * AccountShowCode, SettingsLink).
 */
export function CodeCard({ id, title, code, qr, children }: CodeCardProps) {
  return (
    <Card id={id} title={title} className="account-code split-card--roomy-top">
      {qr === undefined ? null : <QrCode value={qr.link} label={qr.label} />}
      {code === undefined ? null : (
        <p className="account-code__code" translate="no">
          {code}
        </p>
      )}
      {children}
    </Card>
  );
}

/** The QR picture of the last link drawn: a code card with a timer draws again each second. */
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
 * One SVG path with the standard 4-module quiet zone, made on this device: the link never goes to
 * a QR service. Dark on light whatever the theme, so every camera can read it.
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
