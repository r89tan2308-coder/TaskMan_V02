import { describe, expect, it } from 'vitest';
import { deriveTodayOverviewStats } from './todayOverviewStats';

describe('today overview stats', () => {
  it('keeps a due-soon task visible without adding it to today progress', () => {
    expect(
      deriveTodayOverviewStats({
        completedTodayCount: 4,
        todayPendingCount: 2,
        dueSoonCount: 1,
        overdueCount: 0
      })
    ).toEqual({
      progressRemainingCount: 2,
      progressTotalCount: 6,
      progressPercent: 67,
      displayedTodayQueueCount: 3
    });
  });

  it('includes overdue work in today progress but keeps it separate from remaining today', () => {
    expect(
      deriveTodayOverviewStats({
        completedTodayCount: 4,
        todayPendingCount: 2,
        dueSoonCount: 1,
        overdueCount: 1
      })
    ).toEqual({
      progressRemainingCount: 2,
      progressTotalCount: 7,
      progressPercent: 57,
      displayedTodayQueueCount: 3
    });
  });

  it('does not create a day plan from a future task alone', () => {
    expect(
      deriveTodayOverviewStats({
        completedTodayCount: 0,
        todayPendingCount: 0,
        dueSoonCount: 1,
        overdueCount: 0
      })
    ).toEqual({
      progressRemainingCount: 0,
      progressTotalCount: 0,
      progressPercent: 0,
      displayedTodayQueueCount: 1
    });
  });

  it('shows today as complete while future work remains visible', () => {
    expect(
      deriveTodayOverviewStats({
        completedTodayCount: 4,
        todayPendingCount: 0,
        dueSoonCount: 1,
        overdueCount: 0
      })
    ).toEqual({
      progressRemainingCount: 0,
      progressTotalCount: 4,
      progressPercent: 100,
      displayedTodayQueueCount: 1
    });
  });
});
