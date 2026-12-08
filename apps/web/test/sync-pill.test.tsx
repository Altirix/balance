import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SyncPill } from '../src/components/SyncPill';
import { en } from '../src/i18n/en';
import {
  resetSyncStatus,
  setOnline,
  setPendingCount,
  setRetryHandler,
  setSyncError,
  setSyncing,
  watchOnline,
} from '../src/state/sync-status';

afterEach(() => {
  resetSyncStatus();
  setRetryHandler(undefined);
});

describe('SyncPill', () => {
  it('shows synced by default', () => {
    render(<SyncPill />);
    const region = screen.getByRole('status', { name: en.sync.label });
    expect(region).toHaveTextContent(en.sync.synced);
    expect(region).toHaveAttribute('data-sync-state', 'synced');
    // The normal state is a visible label, not only words for screen readers.
    const label = screen.getByText(en.sync.synced);
    expect(label).toHaveClass('sync-pill', 'sync-pill--synced');
    expect(label).not.toHaveClass('sr-only');
  });

  it('shows syncing, pending n, offline and error', () => {
    render(<SyncPill />);
    const region = screen.getByRole('status', { name: en.sync.label });

    act(() => setSyncing(true));
    expect(region).toHaveTextContent(en.sync.syncing);

    act(() => {
      setSyncing(false);
      setPendingCount(3);
    });
    expect(region).toHaveTextContent('3 waiting');

    act(() => setOnline(false));
    expect(region).toHaveTextContent(en.sync.offline);
    expect(region).toHaveAttribute('data-sync-state', 'offline');

    act(() => setSyncError(true));
    expect(screen.getByRole('button', { name: new RegExp(en.sync.error) })).toBeVisible();
    expect(region).toHaveAttribute('data-sync-state', 'error');
  });

  it('retry clears the error and calls the handler', async () => {
    const handler = vi.fn();
    setRetryHandler(handler);
    act(() => setSyncError(true));
    render(<SyncPill />);
    await userEvent.click(screen.getByRole('button', { name: new RegExp(en.sync.error) }));
    expect(handler).toHaveBeenCalledOnce();
    expect(screen.getByRole('status', { name: en.sync.label })).toHaveTextContent(en.sync.synced);
  });

  it('follows browser online and offline events', () => {
    const stop = watchOnline();
    render(<SyncPill />);
    const region = screen.getByRole('status', { name: en.sync.label });
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(region).toHaveTextContent(en.sync.offline);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(region).toHaveTextContent(en.sync.synced);
    stop();
  });
});
