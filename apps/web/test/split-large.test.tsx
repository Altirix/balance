import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PresetRecord } from '@balance/core';
import { newId } from '@balance/schema';
import { describe, expect, it, vi } from 'vitest';
import { en } from '../src/i18n/en';
import PresetMenu from '../src/screens/presets/PresetMenu';
import { naturalCompare, sortPresets } from '../src/features/presets';

describe('preset picker', () => {
  const preset = (name: string): PresetRecord =>
    ({ id: newId(), data: { name }, deleted: false, version: 1 }) as unknown as PresetRecord;

  it('sorts names naturally', () => {
    expect(['Preset 10', 'Preset 2', 'Preset 1'].sort(naturalCompare)).toEqual([
      'Preset 1',
      'Preset 2',
      'Preset 10',
    ]);
    expect(sortPresets([preset('Preset 10'), preset('Preset 2')]).map((x) => x.data.name)).toEqual([
      'Preset 2',
      'Preset 10',
    ]);
  });

  it('lists the presets in natural order in the menu', async () => {
    const presets = Array.from({ length: 10 }, (_, i) => preset(`Preset ${i + 1}`));
    const onChoose = vi.fn();
    render(
      <PresetMenu
        presets={presets}
        chosenId={null}
        lineOf={() => en.presets.picker.lineEqualAll}
        onChoose={onChoose}
        onSave={null}
        canSave={false}
      />,
    );
    const names = within(screen.getByRole('group', { name: en.common.presets }))
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(Array.from({ length: 10 }, (_, i) => `Preset ${i + 1}`));
    await userEvent.click(screen.getByRole('button', { name: 'Preset 10' }));
    expect(onChoose).toHaveBeenCalledWith(presets[9]?.id);
  });
});
