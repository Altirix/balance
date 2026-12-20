import { describe, expect, it } from 'vitest';
import { buildExportFile } from '../src/features/export';
import { prepareImport } from '../src/features/import';
import { LogMaker } from './export-support';

/** prepareImport (features/import/backup-check.ts): the device ID of the restore goes on every event. */

const NOW = new Date('2026-12-05T10:00:00.000Z');

function exportText(): string {
  const log = new LogMaker();
  log.group('Flat');
  log.member('Ana');
  return JSON.stringify(buildExportFile({ confirmed: log.events, pending: [], now: NOW }));
}

describe('restore device ID', () => {
  it('puts the device ID of this device on the events it sends', () => {
    // Arrange
    const text = exportText();

    // Act
    const prepared = prepareImport(text, text.length, 'device-of-restore');

    // Assert
    expect(prepared).toMatchObject({ ok: true });
    const events = 'create' in prepared ? [...prepared.create, ...prepared.replay] : [];
    expect(new Set(events.map((e) => e.device_id))).toEqual(new Set(['device-of-restore']));
  });

  it('refuses a device ID that the server would refuse, before anything is sent', () => {
    // Arrange
    const text = exportText();

    // Act
    const prepared = prepareImport(text, text.length, 'bad id');

    // Assert
    expect(prepared).toEqual({ ok: false, code: 'invalid' });
  });
});
