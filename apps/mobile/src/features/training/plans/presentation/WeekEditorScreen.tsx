import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedRef } from "react-native-reanimated";
import { AppButton, ConfirmDialog, InlineNotice, LoadingState, StickyEditorFooter, TrainingEditorLayout } from "../../../../shared/ui/components/public.ts";
import { chunkRows } from "../../../../shared/ui/components/choiceRows.ts";
import { usePrototypeTheme } from "../../../../shared/ui/theme/PrototypeThemeProvider.tsx";
import { radius, TOUCH_TARGET } from "../../../../shared/ui/theme/style.ts";
import { fonts } from "../../../../shared/ui/theme/typography.ts";
import type { ExerciseLookupPort } from "../domain/ExerciseLookupPort.ts";
import { WEEK_SCOPES, WEEK_TYPES, weekScopeLabels, weekTypeLabels, type Mesocycle, type WeekScope,
  type WeekEditPreview, type WeekType } from "../domain/PeriodizedModel.ts";
import { targetWeeks } from "../domain/PeriodizedRules.ts";
import type { SimpleProgramDraft } from "../domain/SimplePlanModel.ts";
import { validateDraft } from "../domain/SimplePlanRules.ts";
import { StructureEditPreview } from "./StructureEditPreview.tsx";
import type { TrainingPlansRepositoryPort } from "../domain/TrainingPlansRepositoryPort.ts";
import type { RemovedResultsAction, WeekEditSavePort } from "../domain/WeekEditSave.ts";
import type { TrainingParticipantCandidate } from "../domain/ParticipantCandidate.ts";
import { useExerciseLookup } from "./useExerciseLookup.ts";
import { usePickedExercise, type PickedExercise } from "./usePickedExercise.ts";
import { WorkoutsEditor } from "./WorkoutsEditor.tsx";
import { useRecoveryDraftSave } from "./useRecoveryDraftSave.ts";
import type { PeriodizedDraft } from "../domain/PeriodizedDraft.ts";
import { REBASED_NOTICE, rebaseDraft } from "../domain/DraftRebase.ts";
import type { PlannedWorkout } from "../domain/SimplePlanModel.ts";
import { newPlanId } from "./WorkoutsEditor.tsx";
import { weekTypeTone } from "./weekTypeTone.ts";

const errors: Readonly<Record<string, string>> = {
  DRAFT_INVALID: "Неделя не сохранилась: проверьте тренировки.",
  PROGRAM_REVISION_CONFLICT: "Программа изменилась в другом месте. Откройте неделю заново.",
  PROGRAM_ARCHIVED: "Программа в архиве. Восстановите её перед изменением недели.",
  TARGET_NOT_FOUND: "Неделя или участник не найдены.",
  };

const scopeRows = chunkRows(WEEK_SCOPES, 2);

/**
 * Правка недели мезоцикла (§48.6): тренировки, упражнения и подходы — тем же редактором, что в Простом
 * конструкторе; тип недели; перед сохранением — область применения (4 варианта) и участники. Открытая
 * неделя сохраняется как есть, остальным неделям и участникам — та же правка по родству; факты не копируются.
 */
export function WeekEditorScreen({ clientId, programId, mesocycleId, weekIndex, repository, weekEdit, exercises, listCandidates, picked,
  onPickExercise, onSaved, onCancel }: Readonly<{
  clientId: string;
  programId: string;
  mesocycleId: string;
  weekIndex: number;
  repository: TrainingPlansRepositoryPort;
  /** Сохранение с проверкой результатов в убираемых тренировках (ADR-031); без порта — прямая запись. */
  weekEdit?: WeekEditSavePort;
  exercises: ExerciseLookupPort;
  listCandidates: () => Promise<readonly TrainingParticipantCandidate[]>;
  picked: PickedExercise | null;
  onPickExercise: (workoutId: string, replace?: string) => void;
  onSaved: () => void;
  onCancel: () => void;
}>) {
  const { palette } = usePrototypeTheme();
  const colors = palette.tokens;
  const lookup = useExerciseLookup(exercises);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const [mesocycle, setMesocycle] = useState<Mesocycle | null>(null);
  const [draft, setDraft] = useState<SimpleProgramDraft | null>(null);
  const [type, setType] = useState<WeekType>("base");
  const [scope, setScope] = useState<WeekScope>("CURRENT");
  const [revision, setRevision] = useState<number | null>(null);
  // §48.6.3: правка только своей недели не заставляет выбирать других клиентов.
  const [selected, setSelected] = useState<readonly string[]>([clientId]);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [showIssues, setShowIssues] = useState(false);
  const [restored, setRestored] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState<WeekEditPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [replaceConflicts, setReplaceConflicts] = useState<readonly string[]>([]);
  const [baseWorkouts, setBaseWorkouts] = useState<readonly PlannedWorkout[]>([]);
  const [rebased, setRebased] = useState(false);
  const [confirmResults, setConfirmResults] = useState(false);
  const recovery = useRecoveryDraftSave<PeriodizedDraft>((value) => repository.savePeriodizedDraft(clientId, programId, value));
  const { schedule } = recovery;
  useEffect(() => {
    if (dirty && draft !== null && revision !== null) schedule({ kind: "WEEK", baseRevision: revision, draft, clientIds: selected,
      mesocycleId, weekIndex, type, scope, replaceConflicts, baseWorkouts });
  }, [dirty, draft, revision, selected, mesocycleId, weekIndex, type, scope, replaceConflicts, baseWorkouts, schedule]);

  useEffect(() => {
    let active = true;
    void Promise.all([repository.getPeriodizedPlan(clientId, programId), repository.getPeriodizedDraft(clientId, programId,
      `week:${mesocycleId}:${weekIndex}`)]).then(([plan, saved]) => {
      if (!active) return;
      const found = plan?.mesocycles.find((item) => item.id === mesocycleId);
      const week = found?.weeks.find((item) => item.index === weekIndex);
      if (plan === null || found === undefined || week === undefined) { setMessage("Неделя не найдена."); return; }
      setMesocycle(found);
      const week0 = saved?.kind === "WEEK" ? saved : null;
      const stale = week0 !== null && week0.baseRevision !== plan.program.revision && week0.baseWorkouts !== undefined;
      setRebased(stale);
      setDirty(stale);
      setBaseWorkouts(stale || week0?.baseWorkouts === undefined ? week.workouts : week0.baseWorkouts);
      setRevision(stale ? plan.program.revision : saved?.baseRevision ?? plan.program.revision);
      // UI-OWN-044: участники правки — группа мезоцикла (их копии могут лежать в их собственных программах).
      setType(saved?.kind === "WEEK" ? saved.type : week.type);
      setScope(saved?.kind === "WEEK" ? saved.scope : "CURRENT");
      setReplaceConflicts(saved?.kind === "WEEK" && !stale ? saved.replaceConflicts ?? [] : []);
      setSelected([clientId]);
      setDraft(saved === null ? { title: found.title, plan: { weeks: 1, workouts: week.workouts } }
        : stale && week0?.baseWorkouts !== undefined
          ? { ...saved.draft, plan: { ...saved.draft.plan, workouts: rebaseDraft(week0.baseWorkouts, saved.draft.plan.workouts,
            week.workouts, () => newPlanId("r")) } }
          : saved.draft);
      setRestored(saved !== null);
    }).catch(() => { if (active) setMessage("Не удалось открыть неделю."); });
    listCandidates().then((rows) => { if (active) setNames(new Map(rows.map((row) => [row.id, row.displayName]))); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [clientId, listCandidates, mesocycleId, programId, repository, weekIndex]);

  const change = useCallback((next: SimpleProgramDraft) => { setDirty(true); setDraft(next); setReplaceConflicts([]); }, []);
  usePickedExercise(picked, draft, lookup, change);
  const metricsOf = useCallback((exerciseId: string) => lookup?.get(exerciseId)?.metrics ?? null, [lookup]);
  const issues = useMemo(() => draft === null || lookup === null ? [] : validateDraft(draft, metricsOf), [draft, lookup, metricsOf]);
  // Область считается по сохранённому типу открытой недели — так же, как при сохранении.
  const affected = useMemo(() => mesocycle === null ? [] : targetWeeks(mesocycle.weeks, weekIndex, scope), [mesocycle, scope, weekIndex]);

  useEffect(() => {
    let active = true;
    setPreview(null);
    setPreviewError(null);
    if (!draft || revision === null || issues.length > 0) return;
    const timer = setTimeout(() => {
      void repository.previewWeekEdit(clientId, programId, revision, { mesocycleId, weekIndex,
        workouts: draft.plan.workouts, type, scope, clientIds: selected }).then((value) => { if (active) setPreview(value); })
        .catch((error: unknown) => { if (active) setPreviewError(errors[error instanceof Error ? error.message : ""] ?? "Не удалось проверить изменения."); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [clientId, programId, mesocycleId, weekIndex, draft, revision, scope, type, selected, repository, issues.length]);

  if (draft === null || lookup === null || revision === null) {
    return <View style={[styles.center, { backgroundColor: colors.canvas }]}>
      {message !== null ? <InlineNotice kind="error">{message}</InlineNotice> : <LoadingState label="Открываем неделю…" />}
    </View>;
  }

  const save = async (resultsAction?: RemovedResultsAction) => {
    setShowIssues(true);
    if (issues.length > 0) { setMessage(issues[0]?.message ?? "Проверьте неделю."); return; }
    if (preview === null) return;
    setBusy(true);
    setMessage(null);
    try {
      await recovery.beforePublish();
      const input = { mesocycleId, weekIndex, workouts: draft.plan.workouts, type, scope, clientIds: selected, replaceConflicts };
      if (weekEdit === undefined) await repository.saveWeek(clientId, programId, revision, input);
      else await weekEdit.saveWeek({ clientId, programId, expectedRevision: revision, input, ...(resultsAction === undefined ? {} : { resultsAction }) });
      onSaved();
    } catch (error) {
      recovery.resume();
      // В убираемой тренировке есть результаты: тренер выбирает — удалить окончательно или оставить в истории.
      if (error instanceof Error && error.message === "WEEK_HAS_RESULTS") setConfirmResults(true);
      else setMessage(errors[error instanceof Error ? error.message : ""] ?? "Не удалось сохранить. Неделя не изменена.");
    }
    setBusy(false);
  };
  const discard = async () => {
    setBusy(true);
    try {
      const plan = await repository.getPeriodizedPlan(clientId, programId);
      const cycle = plan?.mesocycles.find((item) => item.id === mesocycleId);
      const week = cycle?.weeks.find((item) => item.index === weekIndex);
      if (!plan || !cycle || !week) throw new Error("TARGET_NOT_FOUND");
      await recovery.beforePublish();
      await repository.clearPeriodizedDraft(clientId, programId, `week:${mesocycleId}:${weekIndex}`);
      setDirty(false); setMesocycle(cycle); setRevision(plan.program.revision); setBaseWorkouts(week.workouts); setRebased(false);
      setDraft({ title: cycle.title, plan: { weeks: 1, workouts: week.workouts } });
      setType(week.type); setScope("CURRENT"); setSelected([clientId]); setReplaceConflicts([]); setRestored(false); setMessage(null);
    } catch { setMessage("Не удалось загрузить сохранённую неделю. Изменения остаются в редакторе."); }
    finally { recovery.resume(); setBusy(false); }
  };

  return (
    <TrainingEditorLayout>
      <Animated.ScrollView ref={scrollRef} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {restored ? <InlineNotice kind="info">{rebased ? REBASED_NOTICE : "Восстановлены несохранённые изменения недели."}</InlineNotice> : null}
        {restored || previewError ? <AppButton variant="secondary" label="Отменить несохранённые изменения" disabled={busy}
          onPress={() => { void discard(); }} /> : null}
        <View style={[styles.settings, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          <View style={[styles.heading, { borderColor: colors.border }]}>
            <Text accessibilityRole="header" style={[styles.weekTitle, { color: colors.textPrimary }]}>{`Неделя ${weekIndex}`}</Text>
            <Text style={[styles.cycleTitle, { color: colors.textSecondary }]}>{mesocycle?.title}</Text>
          </View>
          <View>
            <View style={styles.typeHeading}>
              <Text style={[styles.section, { color: colors.textPrimary }]}>Тип недели</Text>
              <Text style={[styles.typeName, { color: colors.textSecondary }]}>{weekTypeLabels[type]}</Text>
            </View>
            <View accessibilityRole="radiogroup" accessibilityLabel="Тип недели" style={styles.dots}>
              {WEEK_TYPES.map((item) => {
                const checked = item === type;
                const tone = weekTypeTone(item, colors);
                return (
                  <Pressable key={item} accessibilityRole="radio" accessibilityLabel={weekTypeLabels[item]} accessibilityState={{ checked }}
                    onPress={() => { setDirty(true); setType(item); setReplaceConflicts([]); }}
                    style={({ pressed }) => [styles.dotTarget, pressed && styles.pressed]}>
                    <View style={[styles.dotRing, { borderColor: checked ? tone : "transparent" }]}>
                      <View style={[styles.dot, { backgroundColor: tone, opacity: checked ? 1 : 0.35 }]} />
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <View style={[styles.application, { borderColor: colors.border }]}>
            <Text style={[styles.section, { color: colors.textPrimary }]}>Применить правки</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="Применить правки" style={styles.scopeGrid}>
              {scopeRows.map((row) => (
                <View key={row[0]} style={styles.scopeRow}>
                  {row.map((item) => {
                    const checked = item === scope;
                    return (
                      <Pressable key={item} accessibilityRole="radio" accessibilityLabel={weekScopeLabels[item]}
                        accessibilityState={{ checked }} onPress={() => { setDirty(true); setScope(item); setReplaceConflicts([]); }}
                        style={({ pressed }) => [styles.scopeOption, {
                          backgroundColor: checked ? colors.accentSoft : colors.surfaceRaised,
                          borderColor: checked ? colors.accentInk : colors.border,
                        }, pressed && styles.pressed]}>
                        <View style={[styles.radio, { borderColor: checked ? colors.accentInk : colors.controlBorder }]}>
                          {checked ? <View style={[styles.radioCenter, { backgroundColor: colors.accentInk }]} /> : null}
                        </View>
                        <Text style={[styles.scopeLabel, { color: checked ? colors.onAccentSoft : colors.textSecondary }]}>{weekScopeLabels[item]}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
            <Text style={[styles.meta, { color: colors.textSecondary }]}>
              {`Изменятся недели: ${affected.join(", ")}. Результаты тренировок не переносятся.`}
            </Text>
            {previewError ? <InlineNotice kind="error">{previewError}</InlineNotice> : preview === null
              ? <Text style={[styles.meta, { color: colors.textMuted }]}>{issues.length > 0 ? "Исправьте поля для проверки изменений." : "Проверяем персональные отличия…"}</Text>
              : <StructureEditPreview preview={preview} names={names} lookup={lookup} replace={replaceConflicts}
                onChange={(keys) => { setDirty(true); setReplaceConflicts(keys); }} />}
          </View>
        </View>
        <WorkoutsEditor draft={draft} change={change} lookup={lookup} issues={issues} showIssues={showIssues} scrollRef={scrollRef}
          onPickExercise={(workoutId) => onPickExercise(workoutId)}
          onReplaceExercise={(workoutId, plannedId) => onPickExercise(workoutId, plannedId)} />
      </Animated.ScrollView>
      <ConfirmDialog visible={confirmResults} destructive confirmBusy={busy} title="В убираемой тренировке есть результаты"
        description="Тренировка с выполненными подходами исчезнет из плана. Удалить результаты окончательно или сохранить их в истории (в программе они будут недоступны, останутся в истории и статистике)?"
        confirmLabel="Удалить с результатами" tertiaryLabel="Сохранить в истории" cancelLabel="Отмена"
        onCancel={() => setConfirmResults(false)}
        onConfirm={() => { setConfirmResults(false); void save("DELETE"); }}
        onTertiary={() => { setConfirmResults(false); void save("KEEP_HISTORY"); }} />
      <StickyEditorFooter actionLabel="Сохранить неделю" busy={busy} disabled={preview === null} onAction={() => { void save(); }}
        onCancel={onCancel}
        message={recovery.error ?? message} messageKind="error"
        note="Тип недели меняется только у этой недели" />
    </TrainingEditorLayout>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, padding: 16, justifyContent: "center" },
  content: { padding: 16, gap: 12, paddingBottom: 24 },
  settings: { borderWidth: 1, borderRadius: radius.md, padding: 11, gap: 8 },
  heading: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 12, rowGap: 4,
    paddingBottom: 10, borderBottomWidth: 1 },
  weekTitle: { flexShrink: 1, fontFamily: fonts.bold, fontSize: 20, lineHeight: 25 },
  cycleTitle: { flexGrow: 1, flexShrink: 1, flexBasis: 130, textAlign: "right", fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  typeHeading: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", columnGap: 8 },
  section: { flexShrink: 1, fontFamily: fonts.semibold, fontSize: 14, lineHeight: 18 },
  typeName: { flexGrow: 1, flexShrink: 1, textAlign: "right", fontFamily: fonts.semibold, fontSize: 13, lineHeight: 18 },
  dots: { flexDirection: "row", marginTop: 3 },
  dotTarget: { flex: 1, minHeight: TOUCH_TARGET, alignItems: "center", justifyContent: "center" },
  dotRing: { width: 32, height: 32, borderWidth: 2, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  dot: { width: 22, height: 22, borderRadius: 11 },
  application: { borderTopWidth: 1, paddingTop: 11, gap: 8 },
  scopeGrid: { gap: 6 },
  scopeRow: { flexDirection: "row", gap: 6 },
  scopeOption: { flex: 1, minWidth: 0, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 7,
    borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: 7, paddingVertical: 5 },
  radio: { width: 14, height: 14, borderRadius: 7, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  radioCenter: { width: 7, height: 7, borderRadius: 3.5 },
  scopeLabel: { flex: 1, fontFamily: fonts.semibold, fontSize: 13, lineHeight: 16 },
  pressed: { opacity: 0.75 },
  meta: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16 },
});
