import { PUBLIC_ORIGIN } from '../config';

/**
 * Build the group link: `<origin>/g#t=<token>&g=<group id>`.
 * Both values sit in the fragment, so no server log or Referer header sees them (D01).
 * The architecture doc gives `#t=<token>`; the group ID is added so the app can find the group.
 */
export function buildGroupLink(
  groupId: string,
  token: string,
  origin: string = PUBLIC_ORIGIN || window.location.origin,
): string {
  const fragment = new URLSearchParams({ t: token, g: groupId }).toString();
  return `${origin}/g#${fragment}`;
}
