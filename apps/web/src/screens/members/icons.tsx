import { Icon, type IconProps } from '../../components/icons';

/* Icons only the member screens use, kept out of components/icons.tsx (start page script). */

/** Paste bank details: a clipboard (Lucide "clipboard-paste", ISC). */
export function PasteIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M15 2H9a1 1 0 0 0-1 1v2a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V3a1 1 0 0 0-1-1Z" />
      <path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2M16 4h2a2 2 0 0 1 2 2v2M11 14h10" />
      <path d="m17 10 4 4-4 4" />
    </Icon>
  );
}
