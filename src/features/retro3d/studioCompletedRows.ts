import type { Retro3DTaskBinding, Retro3DTodayBinding } from './types';

/** Today and earlier history are separate native lists, not alternatives.
 * Preserve each list's existing newest-first order and exact event identity.
 */
export function studioCompletedRows(binding: Pick<Retro3DTodayBinding, 'completedTasks' | 'completedHistoryTasks'>): Retro3DTaskBinding[] {
  const rows: Retro3DTaskBinding[] = [];
  const seenEvents = new Set<string>();
  for (const group of [binding.completedTasks, binding.completedHistoryTasks ?? []]) {
    for (const task of group) {
      const eventId = task.completionEventId;
      if (eventId && seenEvents.has(eventId)) continue;
      if (eventId) seenEvents.add(eventId);
      rows.push(task);
    }
  }
  return rows;
}
