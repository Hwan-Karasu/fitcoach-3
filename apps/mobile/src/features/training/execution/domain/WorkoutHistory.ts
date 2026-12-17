import { historyRange, type HistorySetContext, type HistorySource } from "../../../../shared/training-transfer/TrainingHistory.ts";
import type { PreviousSet, SetFact, SetType, WorkoutExecution, WorkoutSlot } from "./ExecutionModel.ts";
import { localDateOf } from "./ExecutionRules.ts";
import type { ProgramExecution } from "./TrainingExecutionPort.ts";

interface PlannedSet { readonly id: string; readonly reps: number | null; readonly repsMax: number | null }
interface PlannedExercise { readonly id: string; readonly lineageId?: string; readonly exerciseId: string; readonly sets: readonly PlannedSet[] }
interface PlannedWorkout { readonly id: string; readonly lineageId?: string; readonly exercises: readonly PlannedExercise[] }
interface HistoryWeek {
  readonly id: string;
  readonly index: number;
  readonly type: string;
  readonly endDate?: string;
  readonly workouts: readonly PlannedWorkout[];
}

const lineage = (item: Readonly<{ id: string; lineageId?: string }>) => item.lineageId ?? item.id;
export const historySlotKey = (weekIndex: number, workoutId: string) => JSON.stringify([weekIndex, workoutId]);

export function workoutHistoryWeek<T extends HistoryWeek>(weeks: readonly T[], slot: WorkoutSlot): T | undefined {
  return weeks.find((week) => week.index === slot.weekIndex && week.workouts.some((workout) => workout.id === slot.plannedWorkoutId));
}

type HistoryRow = Readonly<{ id: string; type: SetType; range: readonly [number, number] | null; fact?: SetFact }>;
const rowType = (type: SetType) => type === "FAILURE" ? "NORMAL" : type;

function previousValue(fact: SetFact, date: string | null): PreviousSet {
  const sides = fact.sides;
  return { date, values: fact.values, drops: fact.drops,
    sides: sides === null ? null : { left: sides.left.confirmed ? sides.left.values : null, right: sides.right.confirmed ? sides.right.values : null },
    ...(sides === null ? {} : { sideDrops: { left: sides.left.confirmed ? sides.left.drops ?? [] : [],
      right: sides.right.confirmed ? sides.right.drops ?? [] : [] } }) };
}

function compatible(current: HistoryRow, past: HistoryRow, byRange: boolean): boolean {
  return rowType(current.type) === rowType(past.type) && (!byRange || (current.range !== null && past.range !== null
    && current.range[0] === past.range[0] && current.range[1] === past.range[1]));
}

function matchRows(current: readonly HistoryRow[], past: readonly HistoryRow[], date: string | null, byRange: boolean) {
  const matched = new Map<string, PreviousSet>();
  const used = new Set<string>();
  const assigned = new Map<string, HistoryRow>();
  for (const row of current) {
    const same = past.find((old) => old.id === row.id && compatible(row, old, byRange));
    if (same !== undefined) { assigned.set(row.id, same); used.add(same.id); }
  }
  for (const row of current) {
    const old = assigned.get(row.id) ?? past.find((candidate) => !used.has(candidate.id) && compatible(row, candidate, byRange));
    if (old === undefined) continue;
    used.add(old.id);
    if (old.fact?.confirmed) matched.set(row.id, previousValue(old.fact, date));
  }
  return matched;
}

function rowsOf(exercise: PlannedExercise | undefined, facts: readonly SetFact[], past: boolean): readonly HistoryRow[] {
  const byId = new Map(facts.map((fact) => [fact.plannedSetId, fact]));
  const fromFact = (fact: SetFact): HistoryRow => ({ id: fact.plannedSetId, type: fact.setType, fact,
    range: fact.historyContext?.range ?? null });
  const extra = facts.filter((fact) => fact.extra).sort((a, b) => a.position - b.position);
  const planned = (exercise?.sets ?? []).map((set, position) => {
    const fact = byId.get(set.id);
    byId.delete(set.id);
    const row: HistoryRow = { id: set.id, type: fact?.setType ?? "NORMAL",
      range: past ? fact?.historyContext?.range ?? null : historyRange(set.reps, set.repsMax),
      ...(fact === undefined ? {} : { fact }) };
    return { row, position: past ? fact?.position ?? position : position };
  });
  if (past) for (const fact of byId.values()) if (!fact.extra) planned.push({ row: fromFact(fact), position: fact.position });
  return [...extra.map(fromFact), ...planned.sort((a, b) => a.position - b.position).map(({ row }) => row)];
}

function correspondingWorkout(current: PlannedWorkout, currentWeek: HistoryWeek, source: HistoryWeek) {
  const same = source.workouts.filter((workout) => lineage(workout) === lineage(current));
  if (same.length === 1) return same[0];
  return same.length === 0 && currentWeek.workouts.length === 1 && source.workouts.length === 1 ? source.workouts[0] : undefined;
}

interface Candidate {
  readonly week: HistoryWeek;
  readonly order: number;
  readonly workout?: PlannedWorkout;
  readonly recorded?: HistorySetContext;
  readonly execution: WorkoutExecution;
}

/** Shared by the diary and matrix. Both provide one batch of facts and a program-scoped plan. */
export function createWorkoutHistory(weeks: readonly HistoryWeek[], executions: readonly ProgramExecution[], today = localDateOf(new Date())) {
  const orderById = new Map(weeks.map((week, order) => [week.id, order]));
  const planned = new Map(weeks.flatMap((week, order) => week.workouts.map((workout) =>
    [historySlotKey(week.index, workout.id), { week, order, workout }] as const)));
  const candidates = executions.flatMap(({ weekIndex, plannedWorkoutId, execution }): Candidate[] => {
    if (execution.session === null) return [];
    const currentPlan = planned.get(historySlotKey(weekIndex, plannedWorkoutId));
    const recorded = [...execution.facts.values()].find((fact) => fact.historyContext !== undefined)?.historyContext;
    if (currentPlan !== undefined) return [{ ...currentPlan, execution, ...(recorded === undefined ? {} : { recorded }) }];
    if (recorded === undefined) return [];
    const order = orderById.get(recorded.weekId);
    return order === undefined ? [] : [{ week: weeks[order]!, order, recorded, execution }];
  });

  return (weekId: string, workout: PlannedWorkout, current: WorkoutExecution, source: HistorySource): ReadonlyMap<string, PreviousSet> => {
    const order = orderById.get(weekId) ?? -1;
    const week = weeks[order];
    if (week === undefined) return new Map();
    const cutoff = current.session?.actualDate ?? (week.endDate !== undefined && week.endDate < today ? week.endDate : today);
    const start = current.session?.startedAt;
    const sources = candidates.filter((candidate) => {
      if (candidate.order >= order || (source.mode === "WEEK" && candidate.week.id !== source.weekId)) return false;
      const session = candidate.execution.session!;
      if (session.id === current.session?.id || session.actualDate !== null && session.actualDate > cutoff) return false;
      if (session.actualDate === cutoff && start != null && session.startedAt !== null && session.startedAt >= start) return false;
      const counterpart = correspondingWorkout(workout, week, candidate.week);
      if (counterpart !== undefined) {
        if (counterpart.id === candidate.workout?.id) return true;
        if (lineage(counterpart) === lineage(workout)) return false;
      }
      return candidate.recorded !== undefined && candidate.recorded.workoutLineage === lineage(workout);
    }).sort((a, b) => {
      const left = a.execution.session!;
      const right = b.execution.session!;
      return (right.actualDate ?? "").localeCompare(left.actualDate ?? "")
        || (right.startedAt ?? "").localeCompare(left.startedAt ?? "") || b.order - a.order;
    });
    const result = new Map<string, PreviousSet>();
    for (const exercise of workout.exercises) {
      const rows = rowsOf(exercise, [...current.facts.values()].filter((fact) => fact.plannedExerciseId === exercise.id), false);
      const unique = workout.exercises.filter((item) => item.exerciseId === exercise.exerciseId).length === 1;
      for (const candidate of sources) {
        const catalogMatches = (candidate.workout?.exercises ?? []).filter((item) => item.exerciseId === exercise.exerciseId);
        const related = catalogMatches.filter((item) => lineage(item) === lineage(exercise));
        const occurrence = related.length === 1 ? related[0] : related.length === 0 && unique && catalogMatches.length === 1 ? catalogMatches[0] : undefined;
        const allFacts = [...candidate.execution.facts.values()].filter((fact) => fact.exerciseId === exercise.exerciseId);
        const knownOccurrences = new Set(allFacts.filter((fact) => fact.historyContext?.exerciseLineage === lineage(exercise))
          .map((fact) => fact.plannedExerciseId));
        const occurrenceId = knownOccurrences.size === 1 ? [...knownOccurrences][0] : knownOccurrences.size === 0 ? occurrence?.id : undefined;
        if (occurrenceId === undefined) continue;
        const facts = allFacts.filter((fact) => fact.plannedExerciseId === occurrenceId && (source.mode !== "WEEK_TYPE"
          || (fact.historyContext?.weekType ?? candidate.week.type) === week.type));
        if (!facts.some((fact) => fact.confirmed)) continue;
        const matched = matchRows(rows, rowsOf(occurrence?.id === occurrenceId ? occurrence : undefined, facts, true),
          candidate.execution.session!.actualDate, source.mode === "REP_RANGE");
        if (matched.size === 0 && source.mode === "REP_RANGE") continue;
        for (const [id, value] of matched) result.set(id, value);
        break;
      }
    }
    return result;
  };
}
