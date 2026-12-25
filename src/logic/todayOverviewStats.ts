export interface TodayOverviewStatsInput {
  completedTodayCount: number;
  todayPendingCount: number;
  dueSoonCount: number;
  overdueCount: number;
}

export interface TodayOverviewStats {
  progressRemainingCount: number;
  progressTotalCount: number;
  progressPercent: number;
  displayedTodayQueueCount: number;
}

export const deriveTodayOverviewStats = ({
  completedTodayCount,
  todayPendingCount,
  dueSoonCount,
  overdueCount
}: TodayOverviewStatsInput): TodayOverviewStats => {
  const progressRemainingCount = todayPendingCount;
  const progressTotalCount = completedTodayCount + progressRemainingCount + overdueCount;

  return {
    progressRemainingCount,
    progressTotalCount,
    progressPercent:
      progressTotalCount > 0
        ? Math.round((completedTodayCount / progressTotalCount) * 100)
        : 0,
    displayedTodayQueueCount: todayPendingCount + dueSoonCount
  };
};
