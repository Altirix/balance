import { GroupLinkSheet, GroupPinSheet, LeaveGroupSheet } from '../security';
import { DeleteGroupSheet } from './DeleteGroup';

export type MoreSheet = 'pin' | 'link' | 'leave' | 'delete';

/**
 * More's steps that open a sheet on a phone, and the page each is beside the More list on a wide
 * window (screens/settings/SheetPage.tsx, app/routes.tsx).
 */
export const MORE_SHEETS = {
  pin: { Sheet: GroupPinSheet, path: '/more/pin' },
  link: { Sheet: GroupLinkSheet, path: '/more/link' },
  leave: { Sheet: LeaveGroupSheet, path: '/more/leave' },
  delete: { Sheet: DeleteGroupSheet, path: '/more/delete' },
} as const satisfies Record<MoreSheet, unknown>;
