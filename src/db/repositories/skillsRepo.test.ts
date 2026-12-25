import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => {
  const records = new Map<string, unknown>();
  let active = false;
  const get = vi.fn(async (key: string) => {
    if (!active) throw new Error('Read outside transaction');
    return { value: structuredClone(records.get(key)) };
  });
  const put = vi.fn(async ({ key, value }: { key: string; value: unknown }) => {
    if (!active) throw new Error('Write outside transaction');
    records.set(key, structuredClone(value));
  });
  const transaction = vi.fn(async (_mode: string, _table: unknown, run: () => Promise<unknown>) => {
    const before = new Map(records);
    active = true;
    try {
      return await run();
    } catch (error) {
      records.clear();
      for (const [key, value] of before) records.set(key, value);
      throw error;
    } finally {
      active = false;
    }
  });
  return { records, db: { appMeta: { get, put }, transaction } };
});

vi.mock('../index', () => ({ db: store.db }));

import { loadSkillsProfile, SkillsConflictError, updateSkillsProfile, type GroupData } from './skillsRepo';

const defaults = {
  characteristics: [{ id: 'c', name: 'Endurance', value: 5 }],
  skills: [{ id: 's', name: 'Cooking', value: 40 }],
  segments: [{ id: 'w', name: 'Rest', score: 6 }]
};
const changedCharacteristics: GroupData = {
  items: [{ ...defaults.characteristics[0], value: 7 }],
  goals: { c: 9 },
  notes: { c: 'Characteristic note' }
};
const changedSkills: GroupData = {
  items: [{ ...defaults.skills[0], value: 63 }],
  goals: { s: 90 },
  notes: { s: 'Skill note' }
};

describe('skills profile transactions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.records.clear();
  });

  it.each(['characteristics', 'skills'] as const)('keeps another tab’s %s on first save', async group => {
    const other = group === 'skills' ? 'characteristics' : 'skills';
    const first = await loadSkillsProfile(defaults);
    const second = await loadSkillsProfile(structuredClone(defaults));
    const next = { characteristics: changedCharacteristics, skills: changedSkills };
    await updateSkillsProfile(defaults, { kind: 'stats', group, expected: first[group], next: next[group] });
    const saved = await updateSkillsProfile(defaults, {
      kind: 'stats', group: other, expected: second[other], next: next[other]
    });
    expect(saved).toMatchObject(next);
    expect(await loadSkillsProfile(defaults)).toEqual(saved);
    expect(store.db.transaction).toHaveBeenCalledWith('rw', store.db.appMeta, expect.any(Function));
  });

  it.each(['items', 'goals', 'notes'] as const)('rejects stale edits when only %s changed', async field => {
    store.records.set('skillsStats', { skills: defaults.skills, characteristics: defaults.characteristics });
    const original = await loadSkillsProfile(defaults);
    const revised = { ...original.skills, [field]: changedSkills[field] };
    await updateSkillsProfile(defaults, { kind: 'stats', group: 'skills', expected: original.skills, next: revised });
    await expect(updateSkillsProfile(defaults, {
      kind: 'stats', group: 'skills', expected: original.skills, next: changedSkills
    })).rejects.toMatchObject({ name: 'SkillsConflictError', current: { skills: revised } });
    expect((await loadSkillsProfile(defaults)).skills).toEqual(revised);
  });

  it('protects a profile replaced by a restored backup', async () => {
    store.records.set('skillsStats', { skills: changedSkills.items });
    const old = await loadSkillsProfile(defaults);
    store.records.clear();
    await expect(updateSkillsProfile(defaults, {
      kind: 'stats', group: 'skills', expected: old.skills, next: changedSkills
    })).rejects.toBeInstanceOf(SkillsConflictError);
    expect(store.records.size).toBe(0);
  });

  it('rolls back all writes if saving a note fails', async () => {
    const profile = await loadSkillsProfile(defaults);
    const put = store.db.appMeta.put;
    const write = put.getMockImplementation()!;
    put.mockImplementationOnce(write).mockImplementationOnce(write).mockRejectedValueOnce(new Error('Storage full'));
    await expect(updateSkillsProfile(defaults, {
      kind: 'stats', group: 'skills', expected: profile.skills, next: changedSkills
    })).rejects.toThrow('Storage full');
    expect(store.records.size).toBe(0);
  });

  it('prevents stale wheel edits and snapshots the latest saved values', async () => {
    const old = await loadSkillsProfile(defaults);
    const segments = [{ ...old.segments[0], score: 8 }];
    await updateSkillsProfile(defaults, { kind: 'wheel', expected: old.segments, next: segments });
    await expect(updateSkillsProfile(defaults, {
      kind: 'wheel', expected: old.segments, next: old.segments
    })).rejects.toBeInstanceOf(SkillsConflictError);
    const createdAt = '2026-01-01T10:00:00.000Z';
    const first = await updateSkillsProfile(defaults, { kind: 'snapshot', id: 'first', createdAt });
    expect(first.snapshots[0].segments).toEqual(segments);
    await updateSkillsProfile(defaults, { kind: 'stats', group: 'skills', expected: old.skills, next: changedSkills });
    const second = await updateSkillsProfile(defaults, { kind: 'snapshot', id: 'second', createdAt });
    expect(second.snapshots[0].skills).toEqual(changedSkills.items);
    expect(second.snapshots[1]).toEqual(first.snapshots[0]);
    const latest = await updateSkillsProfile(defaults, { kind: 'delete-snapshot', expected: first.snapshots[0] });
    expect(latest.snapshots).toEqual([second.snapshots[0]]);
    await expect(updateSkillsProfile(defaults, {
      kind: 'delete-snapshot', expected: first.snapshots[0]
    })).rejects.toBeInstanceOf(SkillsConflictError);
  });
});
