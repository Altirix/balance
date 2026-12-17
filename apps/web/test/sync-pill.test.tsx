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
  setStorageFull,
  setSyncError,
  setSyncing,
  watchOnline,
} from '../src/state/sync-status';

afterEach(() => {
  resetSyncStatus();
  setRetryHandler(undefined);
});

describe('SyncPill', () => {
  it('shows no pill when synced, and keeps the word for screen readers (D49)', () => {
    render(<SyncPill />);
    const region = screen.getByRole('status', { name: en.sync.label });
    expect(region).toHaveTextContent(en.sync.synced);
    expect(region).toHaveAttribute('data-sync-state', 'synced');
    expect(screen.getByText(en.sync.synced)).toHaveClass('sr-only');
  });

  it('shows a visible pill with its text when not synced', () => {
    render(<SyncPill />);
    act(() => setOnline(false));
    const label = screen.getByText(en.sync.offline);
    expect(label).toBeVisible();
    expect(label).not.toHaveClass('sr-only');
  });

  it('says storage full instead of the count when the offline device is full', () => {
    render(<SyncPill />);
    act(() => setPendingCount(2));

    act(() => {
      setOnline(false);
      setStorageFull(true);
    });

    expect(screen.getByRole('status', { name: en.sync.label })).toHaveTextContent(
      `${en.sync.offline}, ${en.sync.storageFull}${en.sync.storageFullHint}`,
    );
  });

  it('shows no storage warning while online', () => {
    render(<SyncPill />);

    act(() => setStorageFull(true));

    expect(screen.getByRole('status', { name: en.sync.label })).not.toHaveTextContent(
      en.sync.storageFull,
    );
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
