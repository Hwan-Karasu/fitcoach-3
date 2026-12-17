import type { Mesocycle, WeekType } from "./PeriodizedModel.ts";
import type { SimpleWeek } from "./SimpleWorkoutEdit.ts";

export interface HistoryWeek extends SimpleWeek {
  readonly id: string;
  readonly type: WeekType;
  readonly cycleId: string | null;
  readonly cycleTitle: string | null;
  readonly endDate?: string;
}

export function historyWeeks(cycles: readonly Mesocycle[], simpleWeeks: readonly SimpleWeek[] = []): readonly HistoryWeek[] {
  if (cycles.length === 0) return simpleWeeks.map((week) => ({
    ...week, id: `simple:${week.index}`, type: "base", cycleId: null, cycleTitle: null,
  }));
  return cycles.flatMap((cycle) => {
    const start = cycle.startDate == null ? NaN : Date.parse(`${cycle.startDate}T00:00:00Z`);
    return cycle.weeks.map((week) => ({ ...week, cycleId: cycle.id, cycleTitle: cycle.title,
      ...(Number.isFinite(start) ? { endDate: new Date(start + (week.index * 7 - 1) * 86_400_000).toISOString().slice(0, 10) } : {}) }));
  });
}
