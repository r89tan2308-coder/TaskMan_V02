import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockDb = vi.hoisted(() => {
  const makeTable = () => {
    const state = {
      rows: [] as unknown[],
      added: [] as unknown[]
    };
    return {
      state,
      toArray: vi.fn(async () => state.rows),
      clear: vi.fn(async () => {
        state.rows = [];
      }),
      bulkAdd: vi.fn(async (items: unknown[]) => {
        state.added.push(...items);
        state.rows.push(...items);
      })
    };
  };

  const db = {
    tasks: makeTable(),
    projects: makeTable(),
    rewards: makeTable(),
    dailyLogs: makeTable(),
    ledgerEvents: makeTable(),
    appMeta: makeTable(),
    transaction: vi.fn(async (_mode: string, _tables: unknown[], callback: () => Promise<void>) =>
      callback()
    )
  };

  return { db };
});

vi.mock('../index', () => ({
  db: mockDb.db
}));

import { readAllForExport, replaceAllFromImport, validateBackupImportPayload } from './exportImportRepo';
import { REMINDER_CLAIM_KEY, RESTORE_VERSION, TASK_UNDO_GENERATION } from './appMetaRepo';

const tables = [
  mockDb.db.tasks,
  mockDb.db.projects,
  mockDb.db.rewards,
  mockDb.db.dailyLogs,
  mockDb.db.ledgerEvents,
  mockDb.db.appMeta
];

const createdAt = '2026-04-24T06:00:00.000Z';
const updatedAt = '2026-04-24T07:00:00.000Z';

const makeTask = (overrides: Record<string, unknown> = {}) => ({
  id: 'task-1',
  title: 'Backup task',
  bucket: 'today',
  rarity: 'common',
  periodicity: 'one-time',
  createdAt,
  updatedAt,
  ...overrides
});

const makeProject = (overrides: Record<string, unknown> = {}) => ({
  id: 'project-1',
  title: 'Backup project',
  status: 'active',
  createdAt,
  ...overrides
});

const makeReward = (overrides: Record<string, unknown> = {}) => ({
  id: 'reward-1',
  name: 'Coffee',
  cost: 10,
  repeatable: true,
  createdAt,
  updatedAt,
  ...overrides
});

const makeDailyLog = (overrides: Record<string, unknown> = {}) => ({
  id: 'daily-log-1',
  taskId: 'task-1',
  date: '2026-04-24',
  loggedAt: '2026-04-24T08:00:00.000Z',
  deltaXp: 5,
  ...overrides
});

const makeLedgerEvent = (overrides: Record<string, unknown> = {}) => ({
  id: 'event-1',
  kind: 'task',
  taskId: 'task-1',
  deltaXp: 5,
  createdAt: '2026-04-24T08:00:00.000Z',
  ...overrides
});

const makeBackupBundle = (overrides: Record<string, unknown> = {}) => ({
  meta: {
    schemaVersion: 1,
    exportedAt: '2026-04-24T09:00:00.000Z',
    source: 'taskman-pwa'
  },
  tasks: [makeTask()],
  projects: [makeProject()],
  rewards: [makeReward()],
  dailyLogs: [makeDailyLog()],
  ledgerEvents: [makeLedgerEvent()],
  appMeta: {
    interfaceTheme: 'classic'
  },
  ...overrides
});

const expectNoDestructiveWrites = () => {
  expect(mockDb.db.transaction).not.toHaveBeenCalled();
  for (const table of tables) {
    expect(table.clear).not.toHaveBeenCalled();
    expect(table.bulkAdd).not.toHaveBeenCalled();
  }
};

const expectInvalidImportToRejectBeforeRestore = async (payload: unknown) => {
  await expect(replaceAllFromImport(payload as never)).rejects.toThrow(/Invalid backup import/);
  expectNoDestructiveWrites();
};

describe('exportImportRepo', () => {
  beforeEach(() => {
    for (const table of tables) {
      table.state.rows = [];
      table.state.added = [];
      table.toArray.mockClear();
      table.clear.mockClear();
      table.bulkAdd.mockClear();
    }
    mockDb.db.transaction.mockClear();
  });

  it('restores the flat backup bundle produced by readAllForExport', async () => {
    const task = makeTask();
    const project = makeProject();
    const reward = makeReward();
    const dailyLog = makeDailyLog();
    const ledgerEvent = makeLedgerEvent();

    mockDb.db.tasks.state.rows = [task];
    mockDb.db.projects.state.rows = [project];
    mockDb.db.rewards.state.rows = [reward];
    mockDb.db.dailyLogs.state.rows = [dailyLog];
    mockDb.db.ledgerEvents.state.rows = [ledgerEvent];
    mockDb.db.appMeta.state.rows = [
      {
        key: 'interfaceTheme',
        value: 'classic',
        updatedAt: '2026-04-24T07:00:00.000Z'
      }
    ];

    const exported = await readAllForExport({
      schemaVersion: 1,
      exportedAt: '2026-04-24T08:00:00.000Z',
      source: 'taskman-pwa'
    });

    await replaceAllFromImport(exported);

    expect(mockDb.db.transaction).toHaveBeenCalledTimes(2);
    expect(mockDb.db.transaction).toHaveBeenNthCalledWith(1, 'r', tables, expect.any(Function));
    expect(mockDb.db.transaction).toHaveBeenNthCalledWith(2, 'rw', tables, expect.any(Function));
    expect(mockDb.db.tasks.clear).toHaveBeenCalledTimes(1);
    expect(mockDb.db.projects.clear).toHaveBeenCalledTimes(1);
    expect(mockDb.db.tasks.bulkAdd).toHaveBeenCalledWith([task]);
    expect(mockDb.db.projects.bulkAdd).toHaveBeenCalledWith([project]);
    expect(mockDb.db.rewards.bulkAdd).toHaveBeenCalledWith([reward]);
    expect(mockDb.db.dailyLogs.bulkAdd).toHaveBeenCalledWith([dailyLog]);
    expect(mockDb.db.ledgerEvents.bulkAdd).toHaveBeenCalledWith([ledgerEvent]);
    expect(mockDb.db.appMeta.bulkAdd).toHaveBeenCalledWith([
      {
        key: 'interfaceTheme',
        value: 'classic',
        updatedAt: expect.any(String)
      },
      expect.objectContaining({ key: RESTORE_VERSION, value: expect.any(String) })
    ]);
  });

  it('excludes local metadata and rotates the database version even on identical restores', async () => {
    const keys = [TASK_UNDO_GENERATION, RESTORE_VERSION, REMINDER_CLAIM_KEY];
    mockDb.db.appMeta.state.rows = keys.map(key => ({ key, value: 'local', updatedAt }));
    const exported = await readAllForExport({ schemaVersion: 1, exportedAt: updatedAt, source: 'taskman-pwa' });
    expect(exported.appMeta).toEqual({});
    const copy = { ...exported, appMeta: { ...Object.fromEntries(keys.map(key => [key, 'local'])), interfaceTheme: 'classic' } };
    await replaceAllFromImport(copy);
    expect(mockDb.db.appMeta.state.rows).toEqual([
      expect.objectContaining({ key: 'interfaceTheme', value: 'classic' }),
      expect.objectContaining({ key: RESTORE_VERSION, value: expect.not.stringMatching(/^local$/) })
    ]);
    const previous = mockDb.db.appMeta.state.rows[1] as { value: string };
    await replaceAllFromImport(copy);
    expect(mockDb.db.appMeta.state.rows[1]).not.toMatchObject({ value: previous.value });
  });

  it.each([true, false])('rejects duplicate note ids before writing (wrapped: %s)', async wrapped => {
    const first = { id: 'n', title: 'One', body: '', summary: '', rarity: 'common', createdAt, updatedAt };
    const notes = [first, { ...first, title: 'Two' }];
    await expectInvalidImportToRejectBeforeRestore(makeBackupBundle({
      appMeta: { notes: wrapped ? { notes } : notes }
    }));
  });

  it('requires unique checklist ids within each task', async () => {
    const item = { id: 'step', text: 'Check', done: false, order: 0 };
    await expectInvalidImportToRejectBeforeRestore(makeBackupBundle({
      tasks: [makeTask({ checklist: [item, { ...item, order: 1 }] })]
    }));
    const siblings = [makeTask({ checklist: [item] }), makeTask({ id: 'task-2', checklist: [item] })];
    expect(validateBackupImportPayload(makeBackupBundle({ tasks: siblings })).data.tasks).toEqual(siblings);
  });

  it('preserves every orphaned link on export without mutating the live projects table', async () => {
    const tasks = ['x', 'y', 'x'].map((projectId, i) => makeTask({ id: 'task-' + i, projectId }));
    mockDb.db.tasks.state.rows = tasks;
    const recovered = vi.fn();
    const bundle = await readAllForExport({ schemaVersion: 1, exportedAt: updatedAt }, recovered);
    expect(recovered).toHaveBeenCalledWith(2, 0);
    expect(bundle.projects.map(project => project.id)).toEqual(['x', 'y']);
    expect(mockDb.db.projects.state.rows).toEqual([]);
    expect(validateBackupImportPayload(JSON.parse(JSON.stringify(bundle))).data.tasks).toEqual(tasks);
    await replaceAllFromImport(bundle);
    expect(mockDb.db.projects.state.rows).toEqual(bundle.projects);
  });

  it('salvages both local texts in a rollback snapshot without reusing existing ids', async () => {
    const first = { id: 'a', title: 'A', summary: '', body: 'one', rarity: 'rare', createdAt, updatedAt };
    const notes = [first, { ...first, body: 'two' }, { ...first, id: 'recovered-1' }];
    mockDb.db.appMeta.state.rows = [{ key: 'notes', value: { notes }, updatedAt }];
    const step = { id: 'a', text: 'x', order: 1, done: false };
    mockDb.db.tasks.state.rows = [makeTask({ checklist: [step, { ...step, text: 'y' }] })];
    const report = vi.fn();
    const bundle = await readAllForExport({ schemaVersion: 1, exportedAt: updatedAt }, report);
    expect(report).toHaveBeenCalledWith(0, 2);
    expect(bundle.appMeta.notes).toEqual({ notes: [first, { ...first, id: 'recovered-2', body: 'two' }, notes[2]] });
    expect(bundle.tasks[0].checklist).toEqual([step, { ...step, id: 'recovered-1', text: 'y' }]);
    expect(notes[1].id).toBe('a');
    expect(() => validateBackupImportPayload(bundle)).not.toThrow();
  });

  it('refuses to label invalid local data as a usable backup', async () => {
    mockDb.db.tasks.state.rows = [makeTask({ title: '' })];
    await expect(readAllForExport({ schemaVersion: 1, exportedAt: updatedAt })).rejects.toThrow(/title/);
  });

  it('validates the current flat export bundle format', () => {
    expect(validateBackupImportPayload(makeBackupBundle())).toMatchObject({
      meta: {
        schemaVersion: 1,
        source: 'taskman-pwa'
      },
      data: {
        tasks: [{ id: 'task-1' }],
        projects: [{ id: 'project-1' }],
        rewards: [{ id: 'reward-1' }],
        dailyLogs: [{ id: 'daily-log-1' }],
        ledgerEvents: [{ id: 'event-1' }],
        appMeta: {
          interfaceTheme: 'classic'
        }
      }
    });
  });

  it('repairs legacy zero quotas to one for their original period and exports a valid backup', async () => {
    const tasks = [
      makeTask({ id: 'weekly', quota: { count: 0, per: 'week' } }),
      makeTask({ id: 'monthly', quota: { count: 0, per: 'month' } }),
      makeTask({ id: 'valid', quota: { count: 3, per: 'week' } }),
      makeTask({ id: 'no-quota' })
    ];
    const payload = makeBackupBundle({ tasks });
    const validated = validateBackupImportPayload(payload);
    expect(validated.repairedQuotaCount).toBe(2);
    expect(tasks[0]).toMatchObject({ quota: { count: 0, per: 'week' } });
    expectNoDestructiveWrites();

    await replaceAllFromImport(payload as never);
    const exported = await readAllForExport(validated.meta);
    expect(exported.tasks).toEqual([
      { ...tasks[0], quota: { count: 1, per: 'week' } },
      { ...tasks[1], quota: { count: 1, per: 'month' } },
      tasks[2],
      tasks[3]
    ]);
    expect(validateBackupImportPayload(exported).repairedQuotaCount).toBe(0);
  });

  it('preserves task completionReward during backup validation and restore', async () => {
    const task = makeTask({ completionReward: 'Watch a cartoon' });
    const payload = makeBackupBundle({ tasks: [task] });
    const validated = validateBackupImportPayload(payload);

    expect(validated.data.tasks[0]).toMatchObject({
      id: 'task-1',
      completionReward: 'Watch a cartoon'
    });

    await replaceAllFromImport(payload as never);

    expect(mockDb.db.tasks.bulkAdd).toHaveBeenCalledWith([task]);
  });

  it('keeps minimal support for the legacy { meta, data } wrapper', async () => {
    const { meta, ...data } = makeBackupBundle();

    await replaceAllFromImport({ meta, data } as never);

    expect(mockDb.db.transaction).toHaveBeenCalledTimes(1);
    expect(mockDb.db.tasks.bulkAdd).toHaveBeenCalledWith(data.tasks);
  });

  it('normalizes metadata-bearing legacy backups that predate projects and task buckets', async () => {
    const { projects: _projects, ...payload } = makeBackupBundle({
      tasks: [makeTask({ bucket: undefined })],
      dailyLogs: [makeDailyLog({ deltaXp: 5 })]
    });

    const validated = validateBackupImportPayload(payload);

    expect(validated.meta.schemaVersion).toBe(1);
    expect(validated.data.projects).toEqual([]);
    expect(validated.data.appMeta).toEqual({ interfaceTheme: 'classic' });
    expect(validated.data.tasks[0].bucket).toBeTruthy();
    expect(validated.data.dailyLogs[0].deltaXp).toBe(5);
  });


  it('rejects metadata-less collection roots before restore', async () => {
    await expectInvalidImportToRejectBeforeRestore({
      tasks: [],
      rewards: [],
      dailyLogs: [],
      ledgerEvents: [],
      appMeta: {}
    });
  });

  it('rejects empty metadata-less JSON that previously cleared all tables', async () => {
    await expectInvalidImportToRejectBeforeRestore({ tasks: [], rewards: [], ledgerEvents: [] });
  });

  it('rejects complete backups without metadata before restore', async () => {
    const { meta: _meta, ...payload } = makeBackupBundle();
    await expectInvalidImportToRejectBeforeRestore(payload);
  });

  it.each(['dailyLogs', 'appMeta'])(
    'rejects backups missing mandatory %s before restore',
    async (collection) => {
      const payload = makeBackupBundle();
      delete (payload as Record<string, unknown>)[collection];
      await expectInvalidImportToRejectBeforeRestore(payload);
    }
  );

  it('rejects daily logs without deltaXp before restore', async () => {
    await expectInvalidImportToRejectBeforeRestore(
      makeBackupBundle({ dailyLogs: [makeDailyLog({ deltaXp: undefined })] })
    );
  });

  it('rejects an explicitly invalid data wrapper before restore', async () => {
    await expectInvalidImportToRejectBeforeRestore({
      meta: makeBackupBundle().meta,
      data: null
    });
  });

  it.each([
    ['balance wheel', { balanceWheel: { segments: 'not-an-array' } }],
    ['skills stats', { skillsStats: { characteristics: [], skills: 'not-an-array' } }],
    ['Elegant progress ring visibility', { elegantProgressRingEnabled: 'false' }],
    ['Elegant sounds toggle', { elegantSoundsEnabled: 'false' }],
    ['unsupported Elegant interface scale', { elegantInterfaceScale: 105 }],
    ['string Elegant interface scale', { elegantInterfaceScale: '120' }],
    ['external background URL', { handwrittenBackground: 'https://example.com/private.png' }],
    ['injected background URL', { handwrittenBackground: 'data:image/png;base64,AA==") url(https://example.com)' }]
  ])('rejects malformed known appMeta value: %s', async (_label, appMeta) => {
    await expectInvalidImportToRejectBeforeRestore(makeBackupBundle({ appMeta }));
  });

  it('rejects prototype-sensitive appMeta keys', async () => {
    const appMeta = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>;
    await expectInvalidImportToRejectBeforeRestore(makeBackupBundle({ appMeta }));
  });

  it('preserves valid historical and unknown appMeta values', () => {
    const appMeta = {
      interfaceTheme: 'elegant',
      elegantProgressRingEnabled: false,
      elegantSoundsEnabled: true,
      elegantInterfaceScale: 120,
      skillsLayout: { showAdvanced: true },
      handwrittenBackground: 'data:image/png;base64,AA==',
      futureFeatureSetting: { enabled: true }
    };

    const validated = validateBackupImportPayload(makeBackupBundle({ appMeta }));

    expect(validated.data.appMeta).toEqual(appMeta);
  });

  it.each([90, 100, 110, 120])('accepts Elegant interface scale %i', (scale) => {
    const validated = validateBackupImportPayload(
      makeBackupBundle({ appMeta: { elegantInterfaceScale: scale } })
    );

    expect(validated.data.appMeta.elegantInterfaceScale).toBe(scale);
  });

  it.each([true, false])('accepts Elegant sounds enabled value %s', (enabled) => {
    const validated = validateBackupImportPayload(
      makeBackupBundle({ appMeta: { elegantSoundsEnabled: enabled } })
    );

    expect(validated.data.appMeta.elegantSoundsEnabled).toBe(enabled);
  });

  it('accepts the known balance wheel shape', () => {
    const balanceWheel = {
      segments: [{ id: 'health', name: 'Health', score: 7 }]
    };
    const validated = validateBackupImportPayload(
      makeBackupBundle({ appMeta: { balanceWheel } })
    );
    expect(validated.data.appMeta.balanceWheel).toEqual(balanceWheel);
  });
  it('rejects plan exports when they are loaded through backup restore', async () => {
    await expect(
      replaceAllFromImport({
        schemaVersion: 1,
        exportedAt: '2026-04-24T09:00:00.000Z',
        projects: [],
        tasks: []
      } as never)
    ).rejects.toThrow(/plan export/);
    expectNoDestructiveWrites();
  });

  it('rejects missing collections before restore', async () => {
    const { rewards: _rewards, ...payload } = makeBackupBundle();

    await expectInvalidImportToRejectBeforeRestore(payload);
  });

  it('rejects non-array collections before restore', async () => {
    await expectInvalidImportToRejectBeforeRestore(makeBackupBundle({ tasks: {} }));
  });

  it('rejects wrong schemaVersion before restore', async () => {
    await expectInvalidImportToRejectBeforeRestore(
      makeBackupBundle({
        meta: {
          schemaVersion: 2,
          exportedAt: '2026-04-24T09:00:00.000Z'
        }
      })
    );
  });

  it.each([
    ['tasks', { tasks: [makeTask(), makeTask({ title: 'Duplicate task title' })] }],
    ['projects', { projects: [makeProject(), makeProject({ title: 'Duplicate project title' })] }],
    ['rewards', { rewards: [makeReward(), makeReward({ name: 'Duplicate reward name' })] }],
    ['dailyLogs', { dailyLogs: [makeDailyLog(), makeDailyLog({ date: '2026-04-25' })] }],
    [
      'ledgerEvents',
      { ledgerEvents: [makeLedgerEvent(), makeLedgerEvent({ deltaXp: -5 })] }
    ]
  ])('rejects duplicate %s ids before restore', async (_collection, override) => {
    await expectInvalidImportToRejectBeforeRestore(makeBackupBundle(override));
  });

  it.each([
    ['invalid task enum', { tasks: [makeTask({ bucket: 'later' })] }],
    ['invalid reward number', { rewards: [makeReward({ cost: Number.NaN })] }],
    ['zero reward cost', { rewards: [makeReward({ cost: 0 })] }],
    ['fractional reward cost', { rewards: [makeReward({ cost: 1.5 })] }],
    ['unsafe reward cost', { rewards: [makeReward({ cost: Number.MAX_SAFE_INTEGER + 1 })] }],
    ['negative reward cost', { rewards: [makeReward({ cost: -10 })] }],
    ['zero reward cooldown', { rewards: [makeReward({ cooldownHours: 0 })] }],
    ['fractional task quota', { tasks: [makeTask({ quota: { count: 0.5, per: 'week' } })] }],
    ['negative task quota', { tasks: [makeTask({ quota: { count: -1, per: 'month' } })] }],
    ['unsafe task quota', { tasks: [makeTask({ quota: { count: 2 ** 53, per: 'week' } })] }],
    ['string zero quota', { tasks: [makeTask({ quota: { count: '0', per: 'week' } })] }],
    ['zero quota with an invalid period', { tasks: [makeTask({ quota: { count: 0, per: 'year' } })] }],
    ['negative task reminder', { tasks: [makeTask({ deadline: updatedAt, reminder: { offsetMinutes: -5 } })] }],
    ['task reminder without deadline', { tasks: [makeTask({ reminder: { offsetMinutes: 5 } })] }],
    ['zero task xp', { tasks: [makeTask({ xpOverride: 0 })] }],
    ['invalid daily log date', { dailyLogs: [makeDailyLog({ date: '2026-02-31' })] }],
    ['fractional task xp', { tasks: [makeTask({ xpOverride: 1.5 })] }],
    ['fractional task progress', { tasks: [makeTask({ progressValue: 1.5 })] }],
    ['zero project bonus', { projects: [makeProject({ completionBonusXp: 0 })] }],
    ['invalid ledger date', { ledgerEvents: [makeLedgerEvent({ createdAt: 'not-a-date' })] }]
  ])('rejects %s before restore', async (_label, override) => {
    await expectInvalidImportToRejectBeforeRestore(makeBackupBundle(override));
  });

  it('accepts legacy task XP values without rewriting them', async () => {
    await replaceAllFromImport(
      makeBackupBundle({ tasks: [makeTask({ xpOverride: 100 })] }) as never
    );

    expect(mockDb.db.tasks.state.rows).toEqual([
      expect.objectContaining({ id: 'task-1', xpOverride: 100 })
    ]);
  });

  it('rejects task projectId references before restore when the project is missing', async () => {
    await expectInvalidImportToRejectBeforeRestore(
      makeBackupBundle({ tasks: [makeTask({ projectId: 'missing-project' })] })
    );
  });

  it('allows historical log and ledger references to deleted tasks or rewards', async () => {
    await replaceAllFromImport(
      makeBackupBundle({
        dailyLogs: [makeDailyLog({ taskId: 'deleted-task' })],
        ledgerEvents: [
          makeLedgerEvent({ taskId: 'deleted-task' }),
          makeLedgerEvent({
            id: 'reward-event-1',
            kind: 'reward',
            taskId: undefined,
            rewardId: 'deleted-reward',
            deltaXp: -10
          })
        ]
      }) as never
    );

    expect(mockDb.db.transaction).toHaveBeenCalledTimes(1);
    expect(mockDb.db.dailyLogs.bulkAdd).toHaveBeenCalledWith([
      makeDailyLog({ taskId: 'deleted-task' })
    ]);
    expect(mockDb.db.ledgerEvents.bulkAdd).toHaveBeenCalledWith([
      makeLedgerEvent({ taskId: 'deleted-task' }),
      makeLedgerEvent({
        id: 'reward-event-1',
        kind: 'reward',
        taskId: undefined,
        rewardId: 'deleted-reward',
        deltaXp: -10
      })
    ]);
  });
});
