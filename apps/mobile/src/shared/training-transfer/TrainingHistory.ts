export const PROGRAM_HISTORY_MODES = ["LATEST", "WEEK_TYPE", "REP_RANGE"] as const;
export type ProgramHistoryMode = typeof PROGRAM_HISTORY_MODES[number];
export type HistorySource = Readonly<{ mode: ProgramHistoryMode }> | Readonly<{ mode: "WEEK"; weekId: string }>;
export const DEFAULT_HISTORY_MODE: ProgramHistoryMode = "LATEST";

export interface HistorySetContext {
  readonly weekId: string;
  readonly weekType: string;
  readonly workoutLineage: string;
  readonly exerciseLineage: string;
  readonly range: readonly [number, number] | null;
  readonly onlyWorkout: boolean;
  readonly onlyExercise: boolean;
}

export function historyRange(reps: number | null, max: number | null): readonly [number, number] | null {
  return reps === null ? null : [reps, max ?? reps];
}

interface HistoryIdentity {
  readonly id: string;
  readonly lineageId?: string;
}

export function historyContext(week: Readonly<{ id: string; type: string; workouts: readonly unknown[] }>,
  workout: HistoryIdentity & Readonly<{ exercises: readonly Readonly<{ exerciseId: string }>[] }>,
  exercise: HistoryIdentity & Readonly<{ exerciseId: string }>,
  set: Readonly<{ reps: number | null; repsMax: number | null }> | null): HistorySetContext {
  return { weekId: week.id, weekType: week.type, workoutLineage: workout.lineageId ?? workout.id,
    exerciseLineage: exercise.lineageId ?? exercise.id, range: set === null ? null : historyRange(set.reps, set.repsMax),
    onlyWorkout: week.workouts.length === 1, onlyExercise: workout.exercises.filter((item) => item.exerciseId === exercise.exerciseId).length === 1 };
}

export function isHistorySetContext(value: unknown): value is HistorySetContext {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  const range = v.range;
  return typeof v.weekId === "string" && typeof v.weekType === "string" && typeof v.workoutLineage === "string"
    && typeof v.exerciseLineage === "string" && typeof v.onlyWorkout === "boolean" && typeof v.onlyExercise === "boolean"
    && (range === null || (Array.isArray(range) && range.length === 2 && range.every((n) => Number.isInteger(n) && n > 0) && range[0] <= range[1]));
}
