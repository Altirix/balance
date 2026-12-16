import { buildGroupLink } from './link';

export type ShareResult = 'shared' | 'cancelled' | 'copied' | 'failed';

/**
 * Share the group link with the share sheet when the browser has one, else copy it. The one
 * place that shares a group link outside the create-group share step, which has its own buttons.
 */
export async function shareGroupLink(
  groupId: string,
  token: string,
  groupName: string,
  message: string,
): Promise<ShareResult> {
  const url = buildGroupLink(groupId, token);
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: groupName, text: message, url });
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      // The share sheet failed: fall through to copy.
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}
