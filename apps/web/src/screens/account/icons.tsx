import { Icon, type IconProps } from '../../components/icons';

/* Icons only the account screens use. Kept apart from components/icons.tsx, whose module ships
   whole in the start page script. */

/** Show a code: a QR code (Lucide "qr-code", ISC). */
export function QrCodeIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <rect x="3" y="3" width="5" height="5" rx="1" />
      <rect x="16" y="3" width="5" height="5" rx="1" />
      <rect x="3" y="16" width="5" height="5" rx="1" />
      <path d="M21 16h-3a2 2 0 0 0-2 2v3M21 21v.01M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1" />
    </Icon>
  );
}

/** Scan a code: a camera (Lucide "camera", ISC). */
export function CameraIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z" />
      <circle cx="12" cy="13" r="3" />
    </Icon>
  );
}

/** A computer (Lucide "laptop", ISC). */
export function LaptopIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16" />
    </Icon>
  );
}
