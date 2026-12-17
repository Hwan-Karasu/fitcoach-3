import { forwardRef, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BackHandler, Pressable, StyleSheet, Text, View } from "react-native";
import { BottomSheetBackdrop, BottomSheetModal, BottomSheetView, type BottomSheetBackdropProps } from "@gorhom/bottom-sheet";
import { ArrowDown, ArrowUp, ArrowUpDown, Check, Link2, PencilLine, RefreshCw, Unlink, X } from "lucide-react-native";
import { withAlpha } from "../../../../shared/ui/theme/colorAlpha.ts";
import { usePrototypeTheme } from "../../../../shared/ui/theme/PrototypeThemeProvider.tsx";
import { fonts } from "../../../../shared/ui/theme/typography.ts";
import { SET_TYPES, type ActiveWorkoutCard, type SetType } from "../domain/ExecutionModel.ts";
import { rpeTone, setTypeHints, setTypeLabels, setTypeTone } from "./setFormat.ts";

const RPE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export const PickerSheet = forwardRef<BottomSheetModal, Readonly<{ title: string; children: ReactNode; scroll?: boolean }>>(function PickerSheet(
  { title, children, scroll = false }, ref) {
  const { palette } = usePrototypeTheme();
  const colors = palette.tokens;
  const backdrop = useCallback((props: BottomSheetBackdropProps) =>
    <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" />, []);
  // Системное «назад» при открытом окне закрывает окно, а не экран тренировки (UIX-FIT-12): у @gorhom/bottom-sheet своего обработчика нет, и «назад» уходил
  // в навигацию (`usePreventRemove` дневника → вопрос о выходе). Слушатель живёт, пока окно открыто, и регистрируется позже навигационного — срабатывает первым.
  const inner = useRef<BottomSheetModal>(null);
  const [open, setOpen] = useState(false);
  const attach = useCallback((instance: BottomSheetModal | null) => {
    inner.current = instance;
    if (typeof ref === "function") ref(instance); else if (ref !== null) ref.current = instance;
  }, [ref]);
  useEffect(() => {
    if (!open) return undefined;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => { inner.current?.dismiss(); return true; });
    return () => subscription.remove();
  }, [open]);
  return (
    <BottomSheetModal ref={attach} backdropComponent={backdrop} backgroundStyle={{ backgroundColor: colors.canvas }}
      {...(scroll ? { snapPoints: ["86%"], enableDynamicSizing: false } : {})}
      handleIndicatorStyle={{ backgroundColor: colors.border }}
      onChange={(index) => setOpen(index >= 0)} onDismiss={() => setOpen(false)}>
      {scroll ? children : <BottomSheetView style={styles.body}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
        {children}
      </BottomSheetView>}
    </BottomSheetModal>
  );
});

/** Тип подхода (§48.57): нажатие на номер подхода. Выбор сразу закрывает окно. */
export const SetTypeSheet = forwardRef<BottomSheetModal, Readonly<{
  setType: SetType;
  /** Добавленный разминочный подход: тип не меняется, его можно только удалить. */
  extra: boolean;
  /** Без дроп-сета (одностороннее упражнение — дроп со сторонами пока не поддержан). */
  noDrop?: boolean;
  onSelect: (type: SetType) => void;
  onRemove: () => void;
}>>(function SetTypeSheet({ setType, extra, noDrop = false, onSelect, onRemove }, ref) {
  const { palette } = usePrototypeTheme();
  const colors = palette.tokens;
  if (extra) {
    return (
      <PickerSheet ref={ref} title="Разминочный подход">
        <Text style={[styles.optionHint, { color: colors.textSecondary }]}>
          Добавлен к плану на эту тренировку. Удаление уберёт только его — плановые подходы останутся.
        </Text>
        <Pressable accessibilityRole="button" onPress={onRemove}
          style={[styles.option, { borderColor: colors.danger, backgroundColor: withAlpha(colors.danger, 0.1) }]}>
          <Text style={[styles.optionTitle, { color: colors.danger }]}>Удалить подход</Text>
        </Pressable>
      </PickerSheet>
    );
  }
  return (
    <PickerSheet ref={ref} title="Тип подхода">
      {SET_TYPES.filter((type) => !(noDrop && type === "DROP")).map((type) => {
        const tone = setTypeTone(type, colors) ?? colors.textSecondary;
        const selected = type === setType;
        return (
          <Pressable key={type} accessibilityRole="radio" accessibilityState={{ checked: selected }}
            accessibilityLabel={`${setTypeLabels[type]}. ${setTypeHints[type]}`} onPress={() => onSelect(type)}
            style={[styles.option, { borderColor: selected ? tone : colors.border,
              backgroundColor: type === "NORMAL" ? colors.surface : withAlpha(tone, 0.14) }]}>
            <View style={[styles.swatch, { backgroundColor: type === "NORMAL" ? colors.input : tone }]} />
            <View style={styles.optionText}>
              <Text style={[styles.optionTitle, { color: colors.textPrimary }]}>{setTypeLabels[type]}</Text>
              <Text style={[styles.optionHint, { color: colors.textSecondary }]}>{setTypeHints[type]}</Text>
            </View>
            {selected ? <Check size={20} color={colors.textPrimary} strokeWidth={2.2} /> : null}
          </Pressable>
        );
      })}
    </PickerSheet>
  );
});

/** §48.83: тренировки «в работе» у других клиентов — переход сразу в их дневник. */
export const ActiveWorkoutsSheet = forwardRef<BottomSheetModal, Readonly<{
  cards: readonly ActiveWorkoutCard[];
  onOpen: (card: ActiveWorkoutCard) => void;
}>>(function ActiveWorkoutsSheet({ cards, onOpen }, ref) {
  const { palette } = usePrototypeTheme();
  const colors = palette.tokens;
  return (
    <PickerSheet ref={ref} title="Тренировки в работе">
      {cards.map((card) => (
        <Pressable key={`${card.slot.clientId}:${card.slot.programId}:${card.slot.weekIndex}:${card.slot.plannedWorkoutId}`}
          accessibilityRole="button" accessibilityLabel={`${card.clientName}, ${card.workoutTitle}, неделя ${card.slot.weekIndex}`}
          onPress={() => onOpen(card)}
          style={[styles.option, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          <View style={styles.optionText}>
            <Text style={[styles.optionTitle, { color: colors.textPrimary }]} numberOfLines={1}>{card.clientName}</Text>
            <Text style={[styles.optionHint, { color: colors.textSecondary }]} numberOfLines={1}>
              {`${card.workoutTitle} · неделя ${card.slot.weekIndex} · ${card.programTitle}`}
            </Text>
          </View>
        </Pressable>
      ))}
    </PickerSheet>
  );
});

/** RPE 1–10 одним рядом (§48.65 п. 6): нажатие на ячейку RPE; повторное нажатие на выбранное — убрать. */
export const RpeSheet = forwardRef<BottomSheetModal, Readonly<{
  rpe: number | null;
  /** Подзаголовок для одностороннего подхода: «левая сторона» / «правая сторона». */
  side?: string;
  onSelect: (rpe: number | null) => void;
}>>(function RpeSheet({ rpe, side, onSelect }, ref) {
  const { palette } = usePrototypeTheme();
  const colors = palette.tokens;
  return (
    <PickerSheet ref={ref} title={side === undefined ? "RPE — тяжесть подхода" : `RPE — ${side}`}>
      <View style={styles.rpeRow}>
        {RPE_VALUES.map((value) => {
          const selected = value === rpe;
          const tone = rpeTone(value, colors);
          return (
            <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: selected }}
              accessibilityLabel={`RPE ${value}`} hitSlop={{ top: 6, bottom: 6 }} onPress={() => onSelect(selected ? null : value)}
              style={[styles.rpe, { borderColor: selected ? tone : colors.border,
                backgroundColor: selected ? tone : withAlpha(tone, 0.12) }]}>
              <Text style={[styles.rpeText, { color: selected ? colors.canvas : colors.textPrimary }]}>{value}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[styles.optionHint, { color: colors.textSecondary }]}>1 — очень легко, 10 — предел. По желанию.</Text>
      {rpe !== null ? (
        <Pressable accessibilityRole="button" onPress={() => onSelect(null)} style={styles.clear}>
          <Text style={[styles.clearText, { color: colors.danger }]}>Убрать RPE</Text>
        </Pressable>
      ) : null}
    </PickerSheet>
  );
});

const styles = StyleSheet.create({
  body: { padding: 16, paddingBottom: 32, gap: 10 },
  menuRow: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 52, borderRadius: 12, paddingHorizontal: 14 },
  menuText: { flex: 1, fontFamily: fonts.medium, fontSize: 15, lineHeight: 20 },
  title: { fontFamily: fonts.semibold, fontSize: 15, lineHeight: 20, marginBottom: 2 },
  option: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, borderWidth: 1, borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 8 },
  swatch: { width: 14, height: 14, borderRadius: 4 },
  optionText: { flex: 1, gap: 2 },
  optionTitle: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 18 },
  optionHint: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16 },
  rpeRow: { flexDirection: "row", gap: 4 },
  rpe: { flex: 1, minWidth: 0, height: 44, borderRadius: 8, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  rpeText: { fontFamily: fonts.semibold, fontSize: 14 },
  clear: { minHeight: 48, justifyContent: "center", alignSelf: "flex-start" },
  clearText: { fontFamily: fonts.medium, fontSize: 13 },
});

export type ExerciseMenuAction = "order" | "replace" | "superset" | "leaveSuperset" | "plan" | "remove";

/**
 * Меню «⋮» упражнения в дневнике (UI-OWN-037, как в 2.0): правка плана сразу на месте, затем выбор области.
 * «Изменить план тренировки» — полный редактор (повторы, RIR, указания).
 */
export const ExerciseMenuSheet = forwardRef<BottomSheetModal, Readonly<{
  title: string;
  inSuperset: boolean;
  canSuperset: boolean;
  canReorder: boolean;
  onSelect: (action: ExerciseMenuAction) => void;
}>>(function ExerciseMenuSheet({ title, inSuperset, canSuperset, canReorder, onSelect }, ref) {
  const { palette } = usePrototypeTheme();
  const colors = palette.tokens;
  const items: readonly Readonly<{ action: ExerciseMenuAction; label: string; icon: ReactNode; danger?: boolean }>[] = [
    ...(canReorder ? [{ action: "order" as const, label: "Изменить порядок", icon: <ArrowUpDown size={18} color={colors.textPrimary} strokeWidth={1.9} /> }] : []),
    { action: "replace", label: "Заменить упражнение", icon: <RefreshCw size={18} color={colors.textPrimary} strokeWidth={1.9} /> },
    ...(inSuperset ? [{ action: "leaveSuperset" as const, label: "Убрать из суперсета", icon: <Unlink size={18} color={colors.textPrimary} strokeWidth={1.9} /> }]
      : canSuperset ? [{ action: "superset" as const, label: "Добавить в суперсет", icon: <Link2 size={18} color={colors.textPrimary} strokeWidth={1.9} /> }] : []),
    { action: "plan", label: "Изменить план тренировки", icon: <PencilLine size={18} color={colors.textPrimary} strokeWidth={1.9} /> },
    { action: "remove", label: "Удалить упражнение", icon: <X size={18} color={colors.danger} strokeWidth={2} />, danger: true },
  ];
  return (
    <PickerSheet ref={ref} title={title}>
      {items.map((item) => (
        <Pressable key={item.action} accessibilityRole="button" accessibilityLabel={item.label} onPress={() => onSelect(item.action)}
          style={({ pressed }) => [styles.menuRow, { backgroundColor: pressed ? colors.surfaceRaised : colors.surface }]}>
          {item.icon}
          <Text style={[styles.menuText, { color: item.danger === true ? colors.danger : colors.textPrimary }]}>{item.label}</Text>
        </Pressable>
      ))}
    </PickerSheet>
  );
});

/** Суперсет с соседним упражнением: выше или ниже. */
export const SupersetPickSheet = forwardRef<BottomSheetModal, Readonly<{
  above: string | null; below: string | null; onSelect: (side: "above" | "below") => void;
}>>(function SupersetPickSheet({ above, below, onSelect }, ref) {
  const { palette } = usePrototypeTheme();
  const colors = palette.tokens;
  return (
    <PickerSheet ref={ref} title="Суперсет с упражнением">
      {([["above", above], ["below", below]] as const).map(([side, name]) => name === null ? null : (
        <Pressable key={side} accessibilityRole="button" accessibilityLabel={`Суперсет с «${name}» ${side === "above" ? "выше" : "ниже"}`}
          onPress={() => onSelect(side)}
          style={({ pressed }) => [styles.menuRow, { backgroundColor: pressed ? colors.surfaceRaised : colors.surface }]}>
          {side === "above" ? <ArrowUp size={18} color={colors.textPrimary} strokeWidth={1.9} />
            : <ArrowDown size={18} color={colors.textPrimary} strokeWidth={1.9} />}
          <Text style={[styles.menuText, { color: colors.textPrimary }]}>{name}</Text>
        </Pressable>
      ))}
    </PickerSheet>
  );
});
