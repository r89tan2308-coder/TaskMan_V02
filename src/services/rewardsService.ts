import { db } from '../db';
import { getAppMetaValue, setAppMetaValue } from '../db/repositories/appMetaRepo';
import type { Reward } from '../entities/reward/types';
import { EditConflictError, mergeField } from './editConflict';
import { assertRestoreVersion } from './restoreVersion';

const pinnedKey = 'pinnedRewards';
type Terms = Pick<Reward, 'name' | 'cost' | 'repeatable' | 'cooldownHours'>;

// Treat repeatability and cooldown as one choice so merging cannot drop a new cooldown.
const interval = (value: Terms) => value.repeatable === false ? null : value.cooldownHours ?? 0;

export function matchesReward(original: Reward, current: Reward) {
  return original.id === current.id && original.createdAt === current.createdAt &&
    original.name === current.name && original.cost === current.cost && interval(original) === interval(current);
}

export async function readPinnedRewards(): Promise<string[]> {
  const ids = await getAppMetaValue<unknown>(pinnedKey);
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

export async function setRewardPin(reward: Reward, pinned: boolean, version: string | null) {
  return db.transaction('rw', [db.rewards, db.appMeta], async () => {
    await assertRestoreVersion(version);
    const current = await db.rewards.get(reward.id);
    if (!current || !matchesReward(reward, current)) throw new EditConflictError();
    const pins = new Set(await readPinnedRewards());
    if (pinned) pins.add(reward.id);
    else pins.delete(reward.id);
    const ids = [...pins];
    await setAppMetaValue(pinnedKey, ids);
    return ids;
  });
}

export function createReward(reward: Reward, version: string | null) {
  return db.transaction('rw', [db.rewards, db.appMeta], async () => {
    await assertRestoreVersion(version);
    await db.rewards.add(reward);
  });
}

export function updateReward(original: Reward, draft: Terms, version: string | null) {
  return db.transaction('rw', [db.rewards, db.appMeta], async () => {
    await assertRestoreVersion(version);
    const current = await db.rewards.get(original.id);
    if (!current || current.createdAt !== original.createdAt) throw new EditConflictError();
    const cooldown = mergeField(interval(original), interval(draft), interval(current));
    await db.rewards.update(original.id, {
      name: mergeField(original.name, draft.name, current.name),
      cost: mergeField(original.cost, draft.cost, current.cost),
      repeatable: cooldown !== null,
      cooldownHours: cooldown || undefined,
      updatedAt: new Date().toISOString()
    });
  });
}

export function removeReward(original: Reward, version: string | null) {
  return db.transaction('rw', [db.rewards, db.appMeta], async () => {
    await assertRestoreVersion(version);
    const current = await db.rewards.get(original.id);
    if (!current || !matchesReward(original, current)) throw new EditConflictError();
    const ids = await readPinnedRewards();
    if (ids.includes(original.id)) {
      await setAppMetaValue(pinnedKey, ids.filter(id => id !== original.id));
    }
    await db.rewards.delete(original.id);
  });
}
