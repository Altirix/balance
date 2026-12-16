import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAX_RECEIPT_ITEMS } from '@balance/schema';
import { createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { ErrorBoundary } from '../src/app/ErrorBoundary';
import { routes } from '../src/app/routes';
import { dateInZone, deviceTimeZone } from '../src/group/events';
import { nameProblem } from '../src/group/name-check';
import { en } from '../src/i18n/en';
import {
  newItemLine,
  type ItemsDraft,
  type SplitEvaluation,
} from '../src/features/expenses/split-draft';
import { ItemEditor } from '../src/screens/expenses/ItemEditor';
import { resetAll } from './helpers';

beforeEach(resetAll);
afterEach(() => {
  vi.restoreAllMocks();
  return resetAll();
});

describe('nameProblem', () => {
  it('tells empty, long, and forbidden characters apart', () => {
    expect(nameProblem('  ', 10)).toBe('empty');
    expect(nameProblem('x'.repeat(11), 10)).toBe('long');
    expect(nameProblem('a\u0000b', 10)).toBe('chars');
    expect(nameProblem('a‮b', 10)).toBe('chars');
    expect(nameProblem('\uD800', 10)).toBe('chars');
    expect(nameProblem('Ana', 10)).toBeNull();
    expect(nameProblem('a\tb', 10)).toBeNull();
  });
});

describe('time zone fallback', () => {
  it('dateInZone uses UTC for an unknown zone', () => {
    const at = new Date('2026-03-04T23:30:00Z');
    expect(dateInZone('Mars/Olympus', at)).toBe('2026-03-04');
    expect(dateInZone('Pacific/Auckland', at)).toBe('2026-03-05');
  });

  it('deviceTimeZone uses UTC when Intl throws or names an unknown zone', () => {
    const spy = vi.spyOn(Intl, 'DateTimeFormat');
    spy.mockImplementation(() => {
      throw new RangeError('no');
    });
    expect(deviceTimeZone()).toBe('UTC');
    spy.mockRestore();
    const resolved = vi
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ timeZone: 'Mars/Olympus' } as Intl.ResolvedDateTimeFormatOptions);
    expect(deviceTimeZone()).toBe('UTC');
    resolved.mockRestore();
  });
});

describe('error boundary', () => {
  it('shows a reload screen when a child throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    function Broken(): never {
      throw new Error('boom');
    }
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(en.crash.message);
    expect(screen.getByRole('button', { name: en.crash.reload })).toBeVisible();
  });
});

describe('create group name errors', () => {
  it('names the problem when a name has a hidden character', async () => {
    const s = en.screens.createGroup;
    const router = createMemoryRouter(routes, { initialEntries: ['/new'] });
    render(<App router={router} />);
    fireEvent.change(await screen.findByLabelText(s.groupName), { target: { value: 'Flat‮12' } });
    fireEvent.change(screen.getByLabelText(s.yourName), { target: { value: 'An\u0000a' } });
    await userEvent.click(screen.getByRole('button', { name: s.submit }));
    expect(screen.getByText(s.errorNameChars)).toBeVisible();
    expect(screen.getByText(s.errorYourNameChars)).toBeVisible();
  });
});

describe('item editor line cap', () => {
  const evaluation = { preview: null, itemErrors: { lines: {} } } as unknown as SplitEvaluation;
  function items(count: number): ItemsDraft {
    return {
      lines: Array.from({ length: count }, () => newItemLine()),
      discount: '',
      tax: '',
      taxIncluded: false,
      tip: '',
    } as ItemsDraft;
  }
  const props = { members: [], evaluation, currency: 'USD', refund: false };

  it('disables Add item and says why at the schema limit', () => {
    const onChange = vi.fn();
    render(<ItemEditor {...props} items={items(MAX_RECEIPT_ITEMS)} onChange={onChange} />);
    expect(screen.getByRole('button', { name: en.expenses.items.add })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(
      en.expenses.items.limitReached(MAX_RECEIPT_ITEMS),
    );
  });

  it('adds a line below the limit', async () => {
    const onChange = vi.fn();
    render(<ItemEditor {...props} items={items(MAX_RECEIPT_ITEMS - 1)} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: en.expenses.items.add }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
