import { describe, expect, it } from 'vitest';
import { deriveTodayOverviewStats } from '../../logic/todayOverviewStats';
import type { Task } from '../../entities/task/types';
import { buildStudioMainBinding, resolveStudioUndoEntry, uniqueStudioMainTasks, type StudioMainBindingInput } from './studioMainBinding';

const task = (id: string, overrides: Partial<Task> = {}): Task => ({
  id, title: id, rarity: 'common', periodicity: 'one-time', bucket: 'today',
  xpOverride: 5, createdAt: '2026-09-08T10:00:00.000Z', updatedAt: '2026-09-08T10:00:00.000Z', ...overrides
});
const input = (overrides: Partial<StudioMainBindingInput> = {}): StudioMainBindingInput => ({
  dateLabel: '8 сентября', activeQueue: 'today',
  queueLabels: { today: 'Сегодня', inbox: 'Входящие', next: 'Далее', backlog: 'Запас' },
  periodicityLabels: { daily: 'Ежедневно', weekly: 'Раз в неделю', monthly: 'Раз в месяц', yearly: 'Раз в год', 'one-time': 'Разово' },
  queueCounts: { today: 3, inbox: 2, next: 4, backlog: 1 },
  overview: deriveTodayOverviewStats({ completedTodayCount: 4, todayPendingCount: 2, dueSoonCount: 1, overdueCount: 1 }),
  completedTodayCount: 4, dailyXp: 17, xpBalance: 24,
  visibleTasks: [], completedToday: [], remainingDayTasks: [], projectsById: new Map(), loading: false,
  ...overrides
});

describe('main Today to Studio presentation adapter', () => {
  it('preserves main statistics, including overdue but not due-soon in the day denominator', () => {
    const view = buildStudioMainBinding(input());
    expect(view.completedCount).toBe(4);
    expect(view.totalCount).toBe(7);
    expect(view.progressPercent).toBe(57);
    expect(view.queueCounts).toEqual({ today: 3, inbox: 2, next: 4, backlog: 1 });
    expect(view.nextCount).toBe(4);
  });

  it('does not turn future work or a filtered view into a new day plan', () => {
    const data = input({
      visibleTasks: [task('future')],
      overview: deriveTodayOverviewStats({ completedTodayCount: 4, todayPendingCount: 0, dueSoonCount: 1, overdueCount: 0 })
    });
    const view = buildStudioMainBinding(data);
    expect(view.totalCount).toBe(4);
    expect(view.progressPercent).toBe(100);
    expect(buildStudioMainBinding({ ...data, visibleTasks: [] }).progressPercent).toBe(100);
  });

  it('uses canonical main XP and excludes search filtering from available day XP', () => {
    const view = buildStudioMainBinding(input({
      visibleTasks: [task('legacy', { xpOverride: 200 })],
      remainingDayTasks: [task('a', { xpOverride: 2 }), task('b', { xpOverride: 8 }), task('a', { xpOverride: 2 })],
      dailyXp: -2
    }));
    expect(view.tasks[0].xp).toBe(10);
    expect(view.dailyXp).toEqual({ earned: -2, available: 10 });
  });

  it('preserves display order while deduplicating a surfaced task', () => {
    const tasks = [task('overdue'), task('soon'), task('today'), task('soon')];
    expect(uniqueStudioMainTasks(tasks).map((item) => item.id)).toEqual(['overdue', 'soon', 'today']);
    expect(buildStudioMainBinding(input({ visibleTasks: tasks })).tasks.map((item) => item.id))
      .toEqual(['overdue', 'soon', 'today']);
  });

  it('binds checklist/progress/project information without modifying tasks', () => {
    const original = task('check', { projectId: 'p', progressEnabled: true, progressValue: 5,
      checklist: [{ id: 'one', text: 'one', done: true, order: 0 }, { id: 'two', text: 'two', done: false, order: 1 }] });
    const view = buildStudioMainBinding(input({ visibleTasks: [original, task('percent', { progressEnabled: true, progressValue: 33 }), task('plain')],
      projectsById: new Map([['p', { title: 'Main project' }]]) }));
    expect(view.tasks[0]).toMatchObject({ projectLabel: 'Main project', progressPercent: 50, periodicityLabel: 'Разово' });
    expect(view.tasks[1].progressPercent).toBe(35);
    expect(view.tasks[2].progressPercent).toBeUndefined();
    expect(original.progressValue).toBe(5);
    expect(original.checklist?.[1].done).toBe(false);
  });

  it('uses actual ledger XP for completed entries and never marks an active task done', () => {
    const view = buildStudioMainBinding(input({ visibleTasks: [task('a')], completedToday: [{ task: task('b'), eventId: 'event-b', xpDelta: 0 }] }));
    expect(view.tasks[0].completed).toBe(false);
    expect(view.completedTasks[0]).toMatchObject({ id: 'b', completed: true, xp: 0 });
  });

  it('reflects the main serial pending guard instead of promising concurrent writes', () => {
    const view = buildStudioMainBinding(input({ visibleTasks: [task('pending'), task('other')], pendingTaskId: 'pending' }));
    expect(view.tasks[0].pending).toBe(true);
    expect(view.tasks[1]).toMatchObject({ pending: false, disabled: true });
    expect(buildStudioMainBinding(input({ visibleTasks: [task('deleted')], deletingTaskId: 'deleted' })).tasks[0].disabled).toBe(true);
    expect(buildStudioMainBinding(input({ visibleTasks: [task('loading')], loading: true })).tasks[0].disabled).toBe(true);
  });

  it('binds the existing selected reward and current XP balance, without selecting a new reward', () => {
    const view = buildStudioMainBinding(input({ nextReward: { id: 'r', name: 'Чай', cost: 20, repeatable: true, createdAt: '', updatedAt: '' } }));
    expect(view.reward).toEqual({ id: 'r', title: 'Чай', cost: 20, balance: 24, progressPercent: 100, available: true });
    expect(buildStudioMainBinding(input()).reward).toBeNull();
  });

  it('preserves exact completion IDs, timestamps and native history chronology', () => {
    const repeated = task('recurring', { periodicity: 'daily' });
    const view = buildStudioMainBinding(input({
      completedToday: [{ task: repeated, eventId: 'today-event', xpDelta: 4, completedAtLabel: '14:32' }],
      completedHistory: [
        { task: repeated, eventId: 'yesterday-event', xpDelta: 3, completedAtLabel: '7 сентября' },
        { task: repeated, eventId: 'older-event', xpDelta: 2, completedAtLabel: '6 сентября' }
      ]
    }));
    expect(view.completedTasks[0]).toMatchObject({ completionEventId: 'today-event', completedAtLabel: '14:32', canUndo: true });
    expect(view.completedHistoryTasks?.map((entry) => entry.completionEventId)).toEqual(['yesterday-event', 'older-event']);
    expect(view.completedHistoryTasks?.map((entry) => entry.id)).toEqual(['recurring', 'recurring']);
    expect(view.completedHistoryTasks?.map((entry) => entry.xp)).toEqual([3, 2]);
  });

  it('does not advertise undo without a persisted event ID', () => {
    const view = buildStudioMainBinding(input({ completedToday: [{ task: task('a'), eventId: '', xpDelta: 5 }] }));
    expect(view.completedTasks[0].canUndo).toBe(false);
    expect(view.tasks).toEqual([]);
  });

  it('locks completion and undo while one exact historical event is being reversed', () => {
    const repeated = task('recurring');
    const view = buildStudioMainBinding(input({
      visibleTasks: [task('active')], undoEventId: 'target', loggingTaskId: repeated.id,
      completedToday: [{ task: repeated, eventId: 'today', xpDelta: 5 }],
      completedHistory: [{ task: repeated, eventId: 'target', xpDelta: 4 }, { task: repeated, eventId: 'other', xpDelta: 3 }]
    }));
    expect(view.tasks[0].disabled).toBe(true);
    expect(view.completedTasks[0]).toMatchObject({ disabled: true, undoPending: false });
    expect(view.completedHistoryTasks?.[0]).toMatchObject({ disabled: true, undoPending: true });
    expect(view.completedHistoryTasks?.[1]).toMatchObject({ disabled: true, undoPending: false });
  });

  it.each([
    { loading: true }, { pendingTaskId: 'active' }, { loggingTaskId: 'active' }, { deletingTaskId: 'active' }
  ])('disables all undo controls during another operation: %j', (operation) => {
    const view = buildStudioMainBinding(input({
      ...operation, completedToday: [{ task: task('done'), eventId: 'done-event', xpDelta: 4 }]
    }));
    expect(view.completedTasks[0].disabled).toBe(true);
  });
});

describe('exact Studio completion undo resolution', () => {
  const current = { task: task('repeat'), eventId: 'today', xpDelta: 5 };
  const older = { task: task('repeat'), eventId: 'older', xpDelta: 4, periodKey: 'yesterday' };

  it('routes today and history by event ID, not by repeated task ID', () => {
    expect(resolveStudioUndoEntry('repeat', 'today', [current], [older])).toEqual({ kind: 'today', entry: current });
    expect(resolveStudioUndoEntry('repeat', 'older', [current], [older])).toEqual({ kind: 'history', entry: older });
  });

  it.each(['missing', 'project-bonus', '', 'already-reversed'])('does not guess an event for %s', (eventId) => {
    expect(resolveStudioUndoEntry('repeat', eventId, [current], [older])).toBeNull();
  });

  it('rejects a mismatched task even when the event exists', () => {
    expect(resolveStudioUndoEntry('different-task', 'today', [current], [older])).toBeNull();
  });

  it('rejects ambiguous duplicate entries instead of choosing an arbitrary one', () => {
    expect(resolveStudioUndoEntry('repeat', 'today', [current, current], [])).toBeNull();
    expect(resolveStudioUndoEntry('repeat', 'today', [current], [current])).toBeNull();
  });
});
