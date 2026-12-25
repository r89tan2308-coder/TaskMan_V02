import { db } from '../index';
import { getAppMetaValue, setAppMetaValue } from './appMetaRepo';

export type WheelSegment = { id: string; name: string; score: number };
export type StatItem = { id: string; name: string; value: number };
export type StatGroup = 'characteristics' | 'skills';
export type SkillsDefaults = {
  segments: WheelSegment[];
  characteristics: StatItem[];
  skills: StatItem[];
};
export type SkillsSnapshot = SkillsDefaults & { id: string; createdAt: string };
export type GroupData = {
  items: StatItem[];
  goals: Record<string, number>;
  notes: Record<string, string>;
};
export type SkillsProfile = {
  segments: WheelSegment[];
  characteristics: GroupData;
  skills: GroupData;
  snapshots: SkillsSnapshot[];
};

const MAX_SNAPSHOTS = 30;

export class SkillsConflictError extends Error {
  constructor(readonly current: SkillsProfile) {
    super('The saved skills profile has changed.');
    this.name = 'SkillsConflictError';
  }
}

async function readProfile(defaults: SkillsDefaults): Promise<SkillsProfile> {
  const [wheel, stats, goals, notes, history] = await Promise.all([
    getAppMetaValue<{ segments: WheelSegment[] }>('balanceWheel'),
    getAppMetaValue<Record<StatGroup, StatItem[]>>('skillsStats'),
    getAppMetaValue<Record<StatGroup, GroupData['goals']>>('skillsGoals'),
    getAppMetaValue<Record<StatGroup, GroupData['notes']>>('skillsNotes'),
    getAppMetaValue<{ snapshots: SkillsSnapshot[] }>('skillsSnapshots')
  ]);
  const groupData = (group: StatGroup): GroupData => ({
    items: stats?.[group]?.length ? stats[group] : defaults[group],
    goals: goals?.[group] ?? {},
    notes: notes?.[group] ?? {}
  });
  return {
    segments: wheel?.segments?.length ? wheel.segments : defaults.segments,
    characteristics: groupData('characteristics'),
    skills: groupData('skills'),
    snapshots: Array.isArray(history?.snapshots) ? history.snapshots.slice(0, MAX_SNAPSHOTS) : []
  };
}

export const loadSkillsProfile = (defaults: SkillsDefaults) =>
  db.transaction('r', db.appMeta, () => readProfile(defaults));

export type ProfileChange =
  | { kind: 'stats'; group: StatGroup; expected: GroupData; next: GroupData }
  | { kind: 'wheel'; expected: WheelSegment[]; next: WheelSegment[] }
  | { kind: 'snapshot'; id: string; createdAt: string }
  | { kind: 'delete-snapshot'; expected: SkillsSnapshot };

// Compare against the version the editor opened, then write only its part of the
// freshly read profile. This also covers a restore that reuses existing IDs.
export function updateSkillsProfile(defaults: SkillsDefaults, change: ProfileChange) {
  return db.transaction('rw', db.appMeta, async () => {
    const profile = await readProfile(defaults);
    const requireUnchanged = (current: unknown, expected: unknown) => {
      if (JSON.stringify(current) !== JSON.stringify(expected)) throw new SkillsConflictError(profile);
    };
    switch (change.kind) {
      case 'stats': {
        requireUnchanged(profile[change.group], change.expected);
        profile[change.group] = change.next;
        const { characteristics, skills } = profile;
        await setAppMetaValue('skillsStats', { characteristics: characteristics.items, skills: skills.items });
        await setAppMetaValue('skillsGoals', { characteristics: characteristics.goals, skills: skills.goals });
        await setAppMetaValue('skillsNotes', { characteristics: characteristics.notes, skills: skills.notes });
        break;
      }
      case 'wheel':
        requireUnchanged(profile.segments, change.expected);
        profile.segments = change.next;
        await setAppMetaValue('balanceWheel', { segments: profile.segments });
        break;
      case 'snapshot': {
        const snapshot = {
          id: change.id,
          createdAt: change.createdAt,
          segments: profile.segments,
          characteristics: profile.characteristics.items,
          skills: profile.skills.items
        };
        profile.snapshots = [snapshot, ...profile.snapshots].slice(0, MAX_SNAPSHOTS);
        await setAppMetaValue('skillsSnapshots', { snapshots: profile.snapshots });
        break;
      }
      case 'delete-snapshot':
        requireUnchanged(profile.snapshots.find(item => item.id === change.expected.id), change.expected);
        profile.snapshots = profile.snapshots.filter(item => item.id !== change.expected.id);
        await setAppMetaValue('skillsSnapshots', { snapshots: profile.snapshots });
        break;
    }
    return profile;
  });
}
