import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useActivity } from '../src/features/activity/load';

/*
 * Coming back to the Activity tab (features/activity/load.ts): the feed built last time shows at
 * once while the new one builds, so the tab never moves in empty and fills in a moment later.
 */

describe('the Activity feed', () => {
  it('is there at once when the tab opens again', async () => {
    const first = renderHook(() => useActivity('group-return', 'member-1'));
    expect(first.result.current).toBeUndefined();
    await waitFor(() => expect(first.result.current).toBeDefined());
    first.unmount();

    const again = renderHook(() => useActivity('group-return', 'member-1'));

    expect(again.result.current).toBeDefined();
  });

  it('starts empty for a group it has not built yet', () => {
    const other = renderHook(() => useActivity('group-never-opened', 'member-1'));

    expect(other.result.current).toBeUndefined();
  });
});
