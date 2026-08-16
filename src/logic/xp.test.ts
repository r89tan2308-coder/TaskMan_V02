import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TASK_XP,
  isCanonicalTaskXp,
  normalizeTaskXp,
  resolveTaskXpOverrideForSave,
  xpForTask
} from './xp';
import type { Task } from '../entities/task/types';

const baseTask: Task = {
  id: 'task-1',
  title: 'Test',
  bucket: 'today',
  rarity: 'common',
  periodicity: 'daily',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString()
};

describe('xpForTask', () => {
  it('uses the canonical default independently of rarity when no value is stored', () => {
    expect(xpForTask({ ...baseTask, rarity: 'common' })).toBe(DEFAULT_TASK_XP);
    expect(xpForTask({ ...baseTask, rarity: 'rare' })).toBe(DEFAULT_TASK_XP);
    expect(xpForTask({ ...baseTask, rarity: 'epic' })).toBe(DEFAULT_TASK_XP);
    expect(xpForTask({ ...baseTask, rarity: 'legendary' })).toBe(DEFAULT_TASK_XP);
  });

  it('uses a canonical stored value', () => {
    expect(xpForTask({ ...baseTask, xpOverride: 7 })).toBe(7);
  });

  it('normalizes legacy values without mutating the stored task', () => {
    const legacyTask = { ...baseTask, xpOverride: 100 };

    expect(xpForTask(legacyTask)).toBe(10);
    expect(legacyTask.xpOverride).toBe(100);
    expect(normalizeTaskXp(-20)).toBe(1);
    expect(normalizeTaskXp(Number.NaN)).toBe(DEFAULT_TASK_XP);
    expect(resolveTaskXpOverrideForSave(100, 10, false)).toBe(100);
    expect(resolveTaskXpOverrideForSave(100, 9, true)).toBe(9);
    expect(resolveTaskXpOverrideForSave(undefined, 7, false)).toBeUndefined();
  });

  it('recognizes only safe integer values from 1 to 10 as canonical', () => {
    expect(isCanonicalTaskXp(1)).toBe(true);
    expect(isCanonicalTaskXp(10)).toBe(true);
    expect(isCanonicalTaskXp(0)).toBe(false);
    expect(isCanonicalTaskXp(11)).toBe(false);
    expect(isCanonicalTaskXp(5.5)).toBe(false);
  });
});
