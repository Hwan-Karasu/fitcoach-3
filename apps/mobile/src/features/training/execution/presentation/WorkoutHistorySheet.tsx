import { forwardRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { BottomSheetScrollView, type BottomSheetModal } from "@gorhom/bottom-sheet";
import { AppButton, InlineNotice } from "../../../../shared/ui/components/public.ts";
import { usePrototypeTheme } from "../../../../shared/ui/theme/PrototypeThemeProvider.tsx";
import { fonts } from "../../../../shared/ui/theme/typography.ts";
import { weekTypeLabels, type HistoryWeek } from "../../plans/public.ts";
import type { HistorySource } from "../../../../shared/training-transfer/TrainingHistory.ts";
import { PickerSheet } from "./SetPickers.tsx";

const modes = [
  ["LATEST", "Последнее выполнение", "Последнее выполнение упражнения независимо от типа недели."],
  ["WEEK_TYPE", "Параллельная прогрессия", "Последнее выполнение упражнения в неделе аналогичного типа."],
  ["REP_RANGE", "По диапазону повторений", "Последнее выполнение упражнения с таким же плановым диапазоном повторений."],
  ["WEEK", "Конкретная неделя", "Ручной выбор предыдущей недели."],
] as const;

type Scope = "WORKOUT" | "PROGRAM";
interface Props {
  readonly opening: number;
  readonly source: HistorySource;
  readonly overridden: boolean;
  readonly weeks: readonly HistoryWeek[];
  readonly onApply: (source: HistorySource | null, scope: Scope) => Promise<void>;
}

export const WorkoutHistorySheet = forwardRef<BottomSheetModal, Props>(function WorkoutHistorySheet(props, ref) {
  return <PickerSheet ref={ref} title="Источник истории" scroll><HistoryOptions key={props.opening} {...props} /></PickerSheet>;
});

function HistoryOptions({ source, overridden, weeks, onApply }: Props) {
  const { palette: { tokens: colors } } = usePrototypeTheme();
  const [mode, setMode] = useState(source.mode);
  const [scope, setScope] = useState<Scope>(overridden ? "WORKOUT" : "PROGRAM");
  const [weekId, setWeekId] = useState(source.mode === "WEEK" ? source.weekId : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const apply = async (choice: HistorySource | null, target: Scope) => {
    setSaving(true); setError(false);
    try { await onApply(choice, target); }
    catch { setError(true); }
    finally { setSaving(false); }
  };
  const option = (id: string, title: string, selected: boolean, onPress: () => void, hint?: string, disabled = false) => (
    <Pressable key={id} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled: disabled || saving }}
      disabled={disabled || saving} onPress={onPress} style={[styles.option, { borderColor: selected ? colors.accentInk : colors.border,
        backgroundColor: selected ? colors.accentSoft : colors.surface, opacity: disabled ? 0.5 : 1 }]}>
      <Text style={[styles.label, { color: colors.textPrimary }]}>{title}</Text>
      {hint ? <Text style={{ color: colors.textSecondary }}>{hint}</Text> : null}
    </Pressable>
  );
  return <BottomSheetScrollView contentContainerStyle={styles.body}>
    <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>Источник истории</Text>
    {modes.map(([value, label, hint]) => option(value, label, mode === value, () => {
      setMode(value);
      if (value === "WEEK") setScope("WORKOUT");
    }, hint))}
    {mode === "WEEK" ? <View style={styles.group}>
      <Text style={[styles.label, { color: colors.textPrimary }]}>Неделя</Text>
      {weeks.length === 0 ? <Text style={{ color: colors.textSecondary }}>В программе пока нет предыдущих недель.</Text> : null}
      {[...weeks].reverse().map((week) => option(week.id,
        [week.cycleTitle, `Неделя ${week.index}`, weekTypeLabels[week.type]].filter(Boolean).join(" · "),
        weekId === week.id, () => setWeekId(week.id)))}
    </View> : null}
    <Text style={[styles.label, { color: colors.textPrimary }]}>Область применения</Text>
    {option("WORKOUT", "Текущая тренировка", scope === "WORKOUT", () => setScope("WORKOUT"))}
    {option("PROGRAM", "Вся программа", scope === "PROGRAM", () => setScope("PROGRAM"), undefined, mode === "WEEK")}
    {error ? <InlineNotice kind="error">Не удалось применить источник истории.</InlineNotice> : null}
    <AppButton label="Применить" busy={saving} disabled={mode === "WEEK" && !weeks.some((week) => week.id === weekId)}
      onPress={() => { void apply(mode === "WEEK" ? { mode, weekId } : { mode }, scope); }} />
    {overridden ? <AppButton label="Использовать настройку программы" variant="secondary" disabled={saving}
      onPress={() => { void apply(null, "WORKOUT"); }} /> : null}
  </BottomSheetScrollView>;
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 44, gap: 8 },
  group: { gap: 8 },
  option: { padding: 12, borderWidth: 1, borderRadius: 12, gap: 3 },
  label: { fontFamily: fonts.semibold, fontSize: 14 },
  title: { fontFamily: fonts.bold, fontSize: 18 },
});
