import { createContext, forwardRef, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from "react-native";
import { Check, Gauge, NotebookPen, Plus, X } from "lucide-react-native";
import { withAlpha } from "../../../../shared/ui/theme/colorAlpha.ts";
import { usePrototypeTheme } from "../../../../shared/ui/theme/PrototypeThemeProvider.tsx";
import { type PlannedExercise, type PlannedSet } from "../../plans/public.ts";
import { DROPS_MAX, EMPTY_VALUES, NOTE_MAX, type ConfirmationMode, type PreviousSet, type SetFact, type SetType, type SetValues, type Side } from "../domain/ExecutionModel.ts";
import { limitHint, previousPlainValues, previousSides, type SetField } from "../domain/ExecutionRules.ts";
import { compactValues, compactWithDrops, fieldHeaders, fieldNames, parseField, planText, rawOf, rpeTone, sanitizeField,
  setTypeLabels, setTypeTone } from "./setFormat.ts";
import { type SetPatch } from "./useWorkoutDiary.ts";
import { PendingInputWrites } from "../domain/PendingInputWrites.ts";
import { draftKey, sameVisible, visibleConfirmation, type DraftSide, type VisibleSetConfirmation } from "../domain/VisibleSetState.ts";
import { styles } from "./workoutStyles.ts";
import { navigationPerformance } from "../../../../shared/diagnostics/NavigationPerformance.ts";
import { useInputDraft } from "./useInputDraft.ts";
import { inputLatency } from "../../../../shared/diagnostics/InputLatency.ts";
import { setTableLayout } from "./setTableLayout.ts";

/** Пауза после последнего нажатия, после которой значение ячейки записывается. */
const SAVE_DELAY_MS = 700;

type PendingRegistry = PendingInputWrites;
export type SetTarget = Readonly<{ exercise: PlannedExercise; set: PlannedSet; position: number }>;

const SetColumns = createContext<ReturnType<typeof setTableLayout>>(setTableLayout(0, [], false, 1));

export function WorkoutSetTable({ fields, mode, sided, children }: Readonly<{
  fields: readonly SetField[]; mode: ConfirmationMode; sided: boolean; children: ReactNode;
}>) {
  const { palette: { tokens: colors } } = usePrototypeTheme();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const columns = useMemo(() => setTableLayout(width, fields, mode === "MANUAL", fontScale), [width, fields, mode, fontScale]);
  const header = (label: string, columnWidth: number, paddingLeft = 0) => (
    <Text key={label} style={[styles.head, { color: colors.textMuted, width: columnWidth, paddingLeft }]}>{label}</Text>
  );
  const scrollable = columns.width > Math.floor(width);
  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {width > 0 ? <SetColumns.Provider value={columns}>
        <ScrollView horizontal scrollEnabled={scrollable} showsHorizontalScrollIndicator={scrollable}
          keyboardShouldPersistTaps="handled" nestedScrollEnabled style={styles.tableScroll}>
          <View style={[styles.table, { width: columns.width }]}>
            <View style={[styles.row, styles.headRow, { columnGap: columns.gap }]}>
              {header("Сет", columns.marker)}
              {header("План", columns.plan, sided ? columns.side : 0)}
              {header("Пред.", columns.previous)}
              {fields.map((field, index) => header(fieldHeaders[field], columns.values[index]!))}
              {header("RPE", columns.rpe)}
              {mode === "MANUAL" ? <View style={{ width: columns.check }} /> : null}
            </View>
            {children}
          </View>
        </ScrollView>
      </SetColumns.Provider> : null}
    </View>
  );
}

/**
 * Ячейка фактического значения: свой текст ввода; запись — через паузу после ввода или при уходе фокуса.
 * Отложенная запись регистрируется, чтобы смена исхода сначала дописала последнее значение (§48.23 п. 5).
 * Кнопка клавиатуры: «Далее» — в соседнюю ячейку строки (повторы → кг), на последней — «Готово».
 */
const ValueCell = forwardRef(function ValueCell({ cellKey, field, value, pending, onNext, onCommit, onDraft }: Readonly<{
  cellKey: string; field: SetField; value: number | null; pending: PendingRegistry;
  /** Следующая ячейка строки; нет — ячейка последняя. */
  onNext: (() => void) | null;
  onCommit: (value: number | null) => Promise<unknown>;
  /** Введённое число сразу (до записи): `undefined` — неверный ввод. Строка по нему мгновенно показывает «выполнен» или снимает отметку. */
  onDraft: (value: number | null | undefined) => void;
}>, ref: Ref<TextInput>) {
  navigationPerformance.render("ValueCell");
  useEffect(() => { navigationPerformance.mount("ValueCell"); return () => navigationPerformance.unmount("ValueCell"); }, []);
  const { palette } = usePrototypeTheme();
  const colors = palette.tokens;
  const columns = useContext(SetColumns);
  const raw = rawOf({ ...EMPTY_VALUES, [field]: value }, field);
  const focused = useRef(false);
  const { text, invalid, change } = useInputDraft(cellKey, raw, focused.current || pending.has(cellKey));
  const textRef = useRef(raw);
  const valueRef = useRef(value);
  const commitRef = useRef(onCommit);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  valueRef.current = value;
  commitRef.current = onCommit;

  textRef.current = text;
  // Замер разработчика: ячейка отрисована с набранным текстом (INPUT-LAG-1); в релизе вызов пустой.
  useLayoutEffect(() => { inputLatency.end(); }, [text]);

  const flush = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    return pending.flush(cellKey);
  }, [cellKey, pending]);

  useEffect(() => () => { if (pending.has(cellKey)) flush(); }, [cellKey, flush, pending]);

  return (
    <View style={styles.inputCell}>
      <View pointerEvents="none" style={[styles.inputSurface, { height: columns.control, marginTop: -columns.control / 2,
        borderColor: invalid ? colors.danger : colors.border, backgroundColor: colors.surface }]} />
      <TextInput ref={ref} value={text} placeholder="—" placeholderTextColor={colors.textMuted} selectTextOnFocus
        underlineColorAndroid="transparent"
        keyboardType={field === "durationSec" ? "numbers-and-punctuation" : field === "loadGrams" ? "decimal-pad" : "number-pad"}
        accessibilityLabel={fieldNames[field]} accessibilityHint={invalid ? limitHint(field) : undefined}
        returnKeyType={onNext === null ? "done" : "next"} submitBehavior={onNext === null ? "blurAndSubmit" : "submit"}
        onSubmitEditing={() => onNext?.()}
        onFocus={() => { focused.current = true; }}
        onBlur={() => { focused.current = false; flush(); }}
        onChangeText={(typed) => {
          inputLatency.begin();
          const next = sanitizeField(field, typed);
          textRef.current = next;
          if (timer.current !== null) clearTimeout(timer.current);
          timer.current = null;
          const parsed = parseField(field, next);
          change(next, parsed === "invalid");
          pending.set(cellKey, async () => {
            if (parsed === "invalid") return false;
            if (parsed === valueRef.current) return true;
            return await commitRef.current(parsed) !== null;
          });
          timer.current = setTimeout(flush, SAVE_DELAY_MS);
          // После регистрации записи: строка проверяет, действительно ли значение ещё ждёт записи (черновик живёт, пока `pending.has`).
          onDraft(parsed === "invalid" ? undefined : parsed);
        }}
        style={[styles.input, { height: columns.touchHeight, color: colors.textPrimary }]} />
    </View>
  );
});

/**
 * Заметка о выполнении упражнения (§48.67): запись через паузу после ввода или при уходе фокуса; отложенная
 * запись дописывается перед сменой исхода, как у значений подходов.
 */
export function NoteField({ noteKey, value, pending, onCommit }: Readonly<{
  noteKey: string; value: string; pending: PendingRegistry; onCommit: (text: string) => Promise<unknown>;
}>) {
  navigationPerformance.render("NoteField");
  const { palette } = usePrototypeTheme();
  const colors = palette.tokens;
  const focused = useRef(false);
  const { text, change } = useInputDraft(noteKey, value, focused.current || pending.has(noteKey));
  const [openFor, setOpenFor] = useState({ key: noteKey, open: value !== "" });
  const open = openFor.key === noteKey ? openFor.open || value !== "" : value !== "";
  if (openFor.key !== noteKey) setOpenFor({ key: noteKey, open });
  const setOpen = (next: boolean) => setOpenFor({ key: noteKey, open: next });
  const textRef = useRef(value);
  const valueRef = useRef(value);
  const commitRef = useRef(onCommit);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  valueRef.current = value;
  commitRef.current = onCommit;
  textRef.current = text;
  const flush = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    return pending.flush(noteKey);
  }, [noteKey, pending]);
  useEffect(() => () => { if (pending.has(noteKey)) flush(); }, [flush, noteKey, pending]);
  if (!open) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel="Добавить заметку о выполнении" hitSlop={6}
        onPress={() => setOpen(true)} style={styles.noteAdd}>
        <NotebookPen size={15} color={colors.textSecondary} strokeWidth={1.8} />
        <Text style={[styles.noteAddText, { color: colors.textSecondary }]}>Заметка о выполнении</Text>
      </Pressable>
    );
  }
  return (
    <TextInput value={text} multiline maxLength={NOTE_MAX} placeholder="Как прошло: самочувствие, техника, замены…"
      placeholderTextColor={colors.textMuted} accessibilityLabel="Заметка о выполнении"
      autoFocus={value === "" && text === ""}
      onFocus={() => { focused.current = true; }}
      onBlur={() => { focused.current = false; flush(); if (textRef.current.trim() === "") setOpen(false); }}
      onChangeText={(next) => {
        textRef.current = next;
        change(next);
        if (timer.current !== null) clearTimeout(timer.current);
        pending.set(noteKey, async () => next.trim() === valueRef.current.trim() || await commitRef.current(next) !== null);
        timer.current = setTimeout(flush, SAVE_DELAY_MS);
      }}
      style={[styles.note, { color: colors.textPrimary, backgroundColor: colors.input, borderColor: colors.border }]} />
  );
}

/**
 * Строка подхода. Тип красит строку (разминка — жёлтым, отказ — красным, дроп — синим), номер у рабочих
 * подходов не меняется; под дроп-сетом — строки мини-сетов (§48.60), их состав заморожен, пока подход выполнен.
 */
export const SetRow = memo(function SetRow({ scopeKey, exercise, set, position, number, fact, previous, fields, mode, sided, confirming = "",
  pending, onSave, onToggle, onPickType, onPickRpe }: Readonly<{
  exercise: PlannedExercise; set: PlannedSet; position: number; number: number | null; fact: SetFact | undefined; previous: PreviousSet | undefined;
  scopeKey: string;
  fields: readonly SetField[]; mode: ConfirmationMode;
  /** Одностороннее упражнение: две строки «Л» / «П» со своими значениями и отметками (§48.66, §48.70). */
  sided: boolean;
  /** Отметки, которые сейчас пишутся: `S` — подход, `L` / `R` — стороны. Такая галочка приглушена и повтор не принимает. */
  confirming?: string;
  pending: PendingRegistry;
  onSave: (target: SetTarget, patch: SetPatch) => Promise<unknown>;
  /** `confirmed` — какое состояние выбрано нажатием (обратное показанному). */
  onToggle: (target: SetTarget, confirmed: boolean, side?: Side) => void;
  onPickType: (target: SetTarget) => void;
  onPickRpe: (target: SetTarget, side?: Side) => void;
}>) {
  const { palette } = usePrototypeTheme();
  const colors = palette.tokens;
  const columns = useContext(SetColumns);
  // Цель строки собирается из примитивов и неизменных объектов: пропсы строки стабильны, memo срабатывает.
  navigationPerformance.render("SetRow");
  const target = useMemo<SetTarget>(() => ({ exercise, set, position }), [exercise, set, position]);
  // Видимое «выполнен» считается по тексту в ячейках (VisibleSetState), а не по ответу базы: подсветка и отметка меняются мгновенно,
  // запись идёт на фоне. Черновик живёт, пока его ячейка ждёт записи (`pending.has`); дошёл ответ — снова показывается факт.
  const factRef = useRef(fact); factRef.current = fact;
  const draftsRef = useRef<Record<string, number | null>>({});
  const [overlay, setOverlay] = useState<VisibleSetConfirmation | null>(null);
  // Ключ ячейки в реестре записей: `<слот>|<подход>[:<L|R|dN>]:<поле>` — как у `cells(prefix, …)`; место `S` — сам подход, `dN` — мини-сеты дроп-сета.
  const draftCellKey = (side: string, field: string) => `${scopeKey}|${side === "S" ? set.id : `${set.id}:${side}`}:${field}`;
  const liveDrafts = () => {
    const live: Record<string, number | null> = {};
    for (const key of Object.keys(draftsRef.current)) {
      const [side = "S", field = ""] = key.split(":");
      if (pending.has(draftCellKey(side, field))) live[key] = draftsRef.current[key] ?? null;
      else delete draftsRef.current[key];
    }
    return live;
  };
  const storedShown = visibleConfirmation({ mode, fact, fields, sided, drafts: {} });
  // Накладка живёт, пока есть КОРРЕКТНЫЙ черновик, ждущий записи. Неверный ввод (запись которого не уйдёт и «висит») в черновики не попадает,
  // поэтому застрявшая запись не отвязывает строку от факта (например, нажатие галочки в ручном режиме после неверного ввода).
  const waiting = overlay !== null && Object.keys(liveDrafts()).length > 0;
  const shown = waiting ? overlay : storedShown;
  const shownRef = useRef(shown); shownRef.current = shown;
  const onDraft = (prefix: string, field: SetField, value: number | null | undefined) => {
    const suffix = prefix === set.id ? "S" : prefix.startsWith(`${set.id}:`) ? prefix.slice(set.id.length + 1) : "";
    const side: DraftSide | null = suffix === "S" || suffix === "L" || suffix === "R" || /^d\d+$/u.test(suffix) ? suffix as DraftSide : null;
    if (side === null) return;
    const key = draftKey(side, field);
    if (value === undefined) delete draftsRef.current[key]; else draftsRef.current[key] = value;
    const next = visibleConfirmation({ mode, fact: factRef.current, fields, sided, drafts: liveDrafts() });
    const wasShown = shownRef.current;
    setOverlay((current) => sameVisible(current, next) ? current : next);
    // Подход стал выполненным по тексту: пишем строку сразу (не ждём паузы), чтобы таймер отдыха запустился без лишних 700 мс;
    // источник старта прежний — `confirmedNow` из базы, дублей нет. Последующие правки пишутся как раньше, последнее значение побеждает.
    if (mode === "AUTO" && next.confirmed && !wasShown.confirmed) void pending.flushPrefix(`${scopeKey}|${set.id}:`);
  };
  const confirmed = shown.confirmed;
  const type: SetType = fact?.setType ?? "NORMAL";
  const tone = setTypeTone(type, colors);
  const drops = fact?.drops ?? [];
  const marker = number === null ? "Р" : String(number);
  const background = tone !== null ? withAlpha(tone, confirmed ? 0.3 : 0.14)
    : confirmed ? withAlpha(colors.success, 0.14) : colors.surfaceRaised;
  const inputs = useRef(new Map<string, TextInput | null>()).current;
  const actual = (width: number, child: ReactNode, key?: SetField) => <View key={key} style={{ width }}>{child}</View>;
  const manualSpacer = mode === "MANUAL" ? <View style={{ width: columns.check }} /> : null;
  const rowStyle = [styles.row, { columnGap: columns.gap, minHeight: columns.touchHeight }];
  /** Ячейки одной строки (подход, сторона или мини-сет) с переходом «Далее» слева направо. */
  const cells = (prefix: string, valueOf: (field: SetField) => number | null, commit: (field: SetField, value: number | null) => Promise<unknown>) =>
    fields.map((field, index) => {
      const next = fields[index + 1];
      return actual(columns.values[index]!,
        <ValueCell ref={(node) => { inputs.set(`${prefix}:${field}`, node); }} cellKey={`${scopeKey}|${prefix}:${field}`}
          field={field} value={valueOf(field)} pending={pending}
          onNext={next === undefined ? null : () => inputs.get(`${prefix}:${next}`)?.focus()}
          onCommit={(value) => commit(field, value)} onDraft={(value) => onDraft(prefix, field, value)} />, field);
    });
  // §48.80: одна засчитанная сторона — подход частично выполнен (номер подсвечен наполовину).
  const partial = sided && confirmed && shown.left !== shown.right;
  const full = confirmed && !partial;
  const sideValues = (side: Side) => {
    const sideFact = side === "L" ? fact?.sides?.left : fact?.sides?.right;
    return cells(`${set.id}:${side}`, (field) => sideFact?.values[field] ?? null,
      (field, value) => onSave(target, { side: { side, fields: { [field]: value } } }));
  };
  const sideLabel = (side: Side) => {
    const done = side === "L" ? shown.left : shown.right;
    return <View style={[styles.sidePosition, { left: -columns.plan - columns.gap, width: columns.side }]}>
      <Text accessibilityLabel={`${side === "L" ? "Левая" : "Правая"} сторона${done ? ", выполнена" : ""}`}
        style={[styles.sideLabel, { color: done ? colors.success : colors.textSecondary }]}>{side === "L" ? "Л" : "П"}</Text>
    </View>;
  };
  const checkCell = (side?: Side) => {
    if (mode !== "MANUAL") return null;
    const done = side === "L" ? shown.left : side === "R" ? shown.right : confirmed;
    const saving = confirming.includes(side ?? "S");
    const label = side === undefined ? (done ? "Снять отметку выполнения" : "Отметить подход выполненным")
      : `${side === "L" ? "Левая" : "Правая"} сторона: ${done ? "снять отметку" : "отметить выполненной"}`;
    return actual(columns.check,
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: done, busy: saving }} disabled={saving}
        accessibilityLabel={label}
        onPress={() => onToggle(target, !done, side)}
        style={[styles.cellTarget, saving && styles.dim, { minHeight: columns.touchHeight }]}>
        <View style={[styles.controlSurface, { height: columns.control, borderColor: done ? colors.success : colors.border,
          backgroundColor: done ? colors.success : colors.surface }]}>
          <Check size={18} color={done ? colors.canvas : colors.border} strokeWidth={2.4} />
        </View>
      </Pressable>);
  };
  /** Ячейка RPE: у обычного подхода — общий, у одностороннего — своя у каждой стороны (левая — в строке «Л», правая — в строке «П»). */
  const rpeCell = (value: number | null | undefined, label: string, side?: Side) => actual(columns.rpe,
    <Pressable accessibilityRole="button" accessibilityLabel={value ? `RPE ${label} ${value}. Изменить` : `Указать RPE ${label}`}
      onPress={() => onPickRpe(target, side)} style={[styles.cellTarget, { minHeight: columns.touchHeight }]}>
      {value ? <Text style={[styles.rpeText, { color: rpeTone(value, colors) }]}>{value}</Text>
        : <Gauge size={20} color={colors.textMuted} strokeWidth={1.8} />}
    </Pressable>
  );
  const sidesPrevious = sided && previous !== undefined ? previousSides(previous) : null;
  const sideText = (value: SetValues | null | undefined) => value == null ? "—" : compactValues(value, fields);
  const previousText = previous === undefined ? "—"
    : previous.sides !== null ? compactValues(previousPlainValues(previous), fields)
      : compactWithDrops(previous.values, previous.drops, fields);
  /** Плашка «Пред.» — нажатие переносит прошлый результат в эту ячейку (подход, сторону или мини-сет). */
  const previousChip = (text: string, label: string, onTransfer: (() => void) | null) => (
    <Pressable accessibilityRole="button" disabled={onTransfer === null}
      style={[styles.cellTarget, { minHeight: columns.touchHeight }]}
      accessibilityLabel={onTransfer === null ? "Прошлого результата нет" : `${label} ${text}`}
      onPress={onTransfer ?? undefined}>
      {({ pressed }) => (
        <View collapsable={false} style={[styles.previousSurface, {
          minHeight: columns.control,
          borderColor: onTransfer === null ? "transparent" : withAlpha(colors.accentInk, 0.45),
          backgroundColor: onTransfer === null ? "transparent" : withAlpha(colors.accentInk, pressed ? 0.22 : 0.1),
        }]}>
          <Text style={[styles.previousText, { color: onTransfer === null ? colors.textMuted : colors.accentInk }]}>{text}</Text>
        </View>
      )}
    </Pressable>
  );
  const resultRow = (previousCell: ReactNode, values: ReactNode, controls: ReactNode, side?: Side) => (
    <View style={rowStyle}>
      {side === undefined ? null : sideLabel(side)}
      <View style={{ width: columns.previous }}>{previousCell}</View>
      {values}
      {controls}
    </View>
  );
  const dropRow = (key: string, previousCell: ReactNode, values: ReactNode, controls: ReactNode, side?: Side) => (
    <View key={key} style={rowStyle}>
      <View style={{ width: columns.marker + columns.plan + columns.gap }} />
      {resultRow(previousCell, values, controls, side)}
    </View>
  );
  const sideResultRow = (side: Side) => {
    const left = side === "L";
    const old = left ? sidesPrevious?.left : sidesPrevious?.right;
    const sideFact = left ? fact?.sides?.left : fact?.sides?.right;
    const label = left ? "левой стороны" : "правой стороны";
    return resultRow(
      previousChip(sideText(old), `Перенести прошлый результат ${label}`, old ? () => {
        onSave(target, {
          sidesFrom: { left: left ? old : null, right: left ? null : old },
          sideDrops: type === "DROP" ? { side, values: previous?.sides === null ? previous.drops
            : (left ? previous?.sideDrops?.left : previous?.sideDrops?.right) ?? [] } : undefined,
        });
      } : null),
      sideValues(side), <>{rpeCell(sideFact?.rpe, label, side)}{checkCell(side)}</>, side);
  };
  const markerCell = (
    <Pressable accessibilityRole="button" onPress={() => onPickType(target)}
      accessibilityLabel={`Подход ${marker}, ${setTypeLabels[type].toLowerCase()}${full ? ", выполнен" : partial ? ", выполнен частично" : ""}. Сменить тип`}
      style={[styles.cellTarget, { minHeight: columns.touchHeight }]}>
      <View style={[styles.controlSurface, { height: columns.control, borderColor: confirmed ? colors.success : tone ?? colors.border,
        backgroundColor: full ? colors.success : partial ? withAlpha(colors.success, 0.35) : colors.surface }]}>
        <Text style={[styles.markerText, { color: full ? colors.canvas : tone ?? colors.textPrimary }]}>{marker}</Text>
      </View>
    </Pressable>
  );
  return (
    <View style={[styles.block, { backgroundColor: background }]}>
      <View style={rowStyle}>
        <View style={{ width: columns.marker }}>{markerCell}</View>
        <Text style={[styles.plan, { color: colors.textSecondary, width: columns.plan, paddingLeft: sided ? columns.side : 0 }]}>
          {number === null ? "—" : planText(set, fields)}
        </Text>
        <View style={styles.resultRows}>
          {sided ? <>{sideResultRow("L")}{sideResultRow("R")}</> : resultRow(
            previousChip(previousText, "Перенести прошлый результат", previous === undefined ? null : () => {
              const values = previousPlainValues(previous);
              onSave(target, type === "DROP" && previous.sides === null ? { fields: values, drops: previous.drops } : { fields: values });
            }),
            cells(set.id, (field) => fact?.values[field] ?? null, (field, value) => onSave(target, { fields: { [field]: value } })),
            <>{rpeCell(fact?.rpe, "подхода")}{checkCell()}</>)}
        </View>
      </View>
      {type === "DROP" && sided ? (["L", "R"] as const).map((side) => {
        const sideDrops = side === "L" ? fact?.sides?.left.drops ?? [] : fact?.sides?.right.drops ?? [];
        const previousSide = side === "L" ? sidesPrevious?.left : sidesPrevious?.right;
        const oldDrops = previousSide === null || previousSide === undefined ? [] : previous?.sides === null ? previous.drops
          : side === "L" ? previous?.sideDrops?.left ?? [] : previous?.sideDrops?.right ?? [];
        const sideConfirmed = side === "L" ? shown.left : shown.right;
        return <View key={`side-drops-${side}`}>
          {sideDrops.map((drop, index) => dropRow(`${side}-${index}`,
            previousChip(`↳ ${index + 2}  ${sideText(oldDrops[index])}`,
              `Перенести прошлый мини-сет ${index + 2} ${side === "L" ? "левой" : "правой"} стороны`,
              oldDrops[index] ? () => onSave(target, { sideDrop: { side, index, fields: oldDrops[index]! } }) : null),
            cells(`${set.id}:${side}:d${index}`, (field) => drop[field],
              (field, value) => onSave(target, { sideDrop: { side, index, fields: { [field]: value } } })),
            <>{actual(columns.rpe, <Pressable accessibilityRole="button" accessibilityLabel={`Убрать мини-сет ${index + 2} ${side === "L" ? "левой" : "правой"} стороны`}
              disabled={sideConfirmed || sideDrops.length <= 1} style={[styles.cellTarget, { minHeight: columns.touchHeight }, (sideConfirmed || sideDrops.length <= 1) && styles.dim]}
              onPress={() => onSave(target, { sideDrops: { side, values: sideDrops.filter((_, item) => item !== index) } })}>
              <X size={18} color={colors.danger} strokeWidth={2} />
            </Pressable>)}{manualSpacer}</>, side))}
          <View style={rowStyle}><View style={{ width: columns.marker }} />
            <Pressable accessibilityRole="button" disabled={sideConfirmed || sideDrops.length >= DROPS_MAX}
              accessibilityLabel={`Добавить мини-сет ${side === "L" ? "левой" : "правой"} стороны`}
              onPress={() => onSave(target, { sideDrops: { side, values: [...sideDrops, EMPTY_VALUES] } })}
              style={[styles.addDrop, { borderColor: tone ?? colors.border }, (sideConfirmed || sideDrops.length >= DROPS_MAX) && styles.dim]}>
              <Plus size={16} color={colors.accentInk} strokeWidth={2.2} />
              <Text style={[styles.addDropText, { color: colors.accentInk }]}>Мини-сет {side === "L" ? "Л" : "П"}</Text>
            </Pressable>
          </View>
        </View>;
      }) : null}
      {type === "DROP" && !sided ? <>
        {drops.map((drop, index) => dropRow(`drop-${index}`,
            previousChip(`↳ ${index + 2}  ${sideText(previous?.drops[index])}`,
              `Перенести прошлый мини-сет ${index + 2}`,
              previous?.drops[index] === undefined ? null : () => onSave(target, { drop: { index, fields: previous.drops[index]! } })),
            cells(`${set.id}:d${index}`, (field) => drop[field],
              (field, value) => onSave(target, { drop: { index, fields: { [field]: value } } })),
            <>{actual(columns.rpe, <Pressable accessibilityRole="button" accessibilityLabel={`Убрать мини-сет ${index + 2}`}
              disabled={confirmed || drops.length <= 1} style={[styles.cellTarget, { minHeight: columns.touchHeight }, (confirmed || drops.length <= 1) && styles.dim]}
              onPress={() => onSave(target, { drops: drops.filter((_, item) => item !== index) })}>
              <X size={18} color={colors.danger} strokeWidth={2} />
            </Pressable>)}{manualSpacer}</>))}
        <View style={rowStyle}>
          <View style={{ width: columns.marker }} />
          <Pressable accessibilityRole="button" disabled={confirmed || drops.length >= DROPS_MAX}
            accessibilityLabel="Добавить мини-сет"
            accessibilityHint={confirmed ? "Подход выполнен — сначала снимите выполнение" : undefined}
            onPress={() => onSave(target, { drops: [...drops, EMPTY_VALUES] })}
            style={[styles.addDrop, { borderColor: tone ?? colors.border }, (confirmed || drops.length >= DROPS_MAX) && styles.dim]}>
            <Plus size={16} color={colors.accentInk} strokeWidth={2.2} />
            <Text style={[styles.addDropText, { color: colors.accentInk }]}>Мини-сет</Text>
          </Pressable>
        </View>
      </> : null}
    </View>
  );
});
