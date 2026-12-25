import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockDb = vi.hoisted(() => {
  const makeTable = () => {
    const state = { rows: [] as unknown[] };
    return {
      state,
      toArray: vi.fn(async () => state.rows),
      clear: vi.fn(async () => { state.rows = []; }),
      bulkAdd: vi.fn(async (rows: unknown[]) => { state.rows.push(...rows); })
    };
  };
  return {
    tasks: makeTable(),
    projects: makeTable(),
    rewards: makeTable(),
    dailyLogs: makeTable(),
    ledgerEvents: makeTable(),
    appMeta: makeTable(),
    transaction: vi.fn(async (_mode: string, _tables: unknown[], callback: () => Promise<unknown>) => callback())
  };
});

vi.mock('../index', () => ({ db: mockDb }));
vi.mock('../../services/appBadgeService', () => ({ scheduleAppBadgeRefresh: vi.fn() }));

import { readAllForExport, replaceAllFromImport, validateBackupImportPayload } from './exportImportRepo';

const tables = [mockDb.tasks, mockDb.projects, mockDb.rewards, mockDb.dailyLogs, mockDb.ledgerEvents, mockDb.appMeta];
const meta = {
  schemaVersion: 1,
  exportedAt: '2026-09-08T12:00:00.000Z',
  source: 'taskman-pwa' as const
};
const makeBundle = (appMeta: Record<string, unknown>) => ({
  meta,
  tasks: [],
  projects: [],
  rewards: [],
  dailyLogs: [],
  ledgerEvents: [],
  appMeta
});

describe('Studio 3D backup preferences', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const table of tables) table.state.rows = [];
  });

  it.each(['classic', 'elegant', 'vault', 'handwritten', 'hud', 'instrument', 'studio3d'])(
    'accepts the existing or new theme %s without rewriting it', (interfaceTheme) => {
      const appMeta = { interfaceTheme };
      expect(validateBackupImportPayload(makeBundle(appMeta)).data.appMeta).toEqual(appMeta);
    }
  );

  it.each([true, false])('round-trips Studio booleans (%s) and preserves unrelated preferences', async (enabled) => {
    const appMeta = {
      interfaceTheme: 'studio3d',
      studioRealisticLighting: enabled,
      studioCompletionLiquid: !enabled,
      studioTouchDragEnabled: enabled,
      studioDeviceTiltEnabled: !enabled,
      appLocale: 'en',
      appOrientationMode: 'landscape',
      elegantInterfaceScale: 120,
      elegantSoundsEnabled: false,
      elegantProgressRingEnabled: false,
      petEnabled: false,
      handwrittenBackground: null,
      customFuturePreference: { retained: true }
    };
    mockDb.appMeta.state.rows = Object.entries(appMeta).map(([key, value]) => ({
      key, value, updatedAt: meta.exportedAt
    }));

    const exported = await readAllForExport(meta);
    expect(exported.appMeta).toEqual(appMeta);
    await replaceAllFromImport(exported);
    const restored = await readAllForExport(meta);
    expect(restored.appMeta).toEqual(appMeta);
  });

  it('does not add Studio preferences or change the selected theme in a historical backup', () => {
    const appMeta = { interfaceTheme: 'vault', appLocale: 'ru', appOrientationMode: 'auto' };
    expect(validateBackupImportPayload(makeBundle(appMeta)).data.appMeta).toEqual(appMeta);
  });

  describe.each(['studioRealisticLighting', 'studioCompletionLiquid', 'studioTouchDragEnabled', 'studioDeviceTiltEnabled'])(
    '%s accepts only booleans', (key) => {
      it.each(['false', 'true', 0, 1, null, {}, [], undefined])(
        'rejects %j before entering a restore transaction', async (value) => {
          for (const table of tables) table.state.rows = [{ untouched: true }];
          await expect(replaceAllFromImport(makeBundle({ interfaceTheme: 'studio3d', [key]: value })))
            .rejects.toThrow(`appMeta.${key} must be a boolean`);
          expect(mockDb.transaction).not.toHaveBeenCalled();
          for (const table of tables) {
            expect(table.clear).not.toHaveBeenCalled();
            expect(table.bulkAdd).not.toHaveBeenCalled();
            expect(table.state.rows).toEqual([{ untouched: true }]);
          }
        }
      );
    }
  );

  it('still rejects unsupported theme values before writing', async () => {
    await expect(replaceAllFromImport(makeBundle({ interfaceTheme: 'studio-unknown' })))
      .rejects.toThrow('appMeta.interfaceTheme contains an unsupported value');
    expect(mockDb.transaction).not.toHaveBeenCalled();
  });
});
