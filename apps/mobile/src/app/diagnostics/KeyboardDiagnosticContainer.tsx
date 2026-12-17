import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, Dimensions, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from "react-native";
import { KeyboardAvoidingView, KeyboardController, KeyboardEvents, useKeyboardHandler } from "react-native-keyboard-controller";
import { scheduleOnRN } from "react-native-worklets";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { KeyboardInsetView } from "../../shared/ui/components/public.ts";
import { FIELD_DIAGNOSTICS, KEYBOARD_COMPARISON, keyboardDiagnostics } from "../../shared/diagnostics/KeyboardDiagnostics.ts";
import { FieldDiagnosticPanel } from "./FieldDiagnosticPanel.tsx";
import { KeyboardGeometry } from "../../shared/diagnostics/KeyboardGeometry.tsx";
import { usePrototypeTheme } from "../../shared/ui/theme/PrototypeThemeProvider.tsx";

export function KeyboardDiagnosticContainer({ children, style }: Readonly<{ children: ReactNode; style?: StyleProp<ViewStyle> }>) {
  if (!KEYBOARD_COMPARISON) return <KeyboardInsetView style={style}>{children}</KeyboardInsetView>;
  return <DiagnosticContainer style={style}>{children}</DiagnosticContainer>;
}

function DiagnosticContainer({ children, style }: Readonly<{ children: ReactNode; style?: StyleProp<ViewStyle> }>) {
  const config = useSyncExternalStore(keyboardDiagnostics.subscribe, keyboardDiagnostics.snapshot);
  const Container = config.variant === "current" ? KeyboardInsetView : KeyboardAvoidingView;
  return <Container style={style} {...(config.variant === "standard" ? { behavior: "padding" as const, automaticOffset: true } : {})}>
    <KeyboardGeometry name="root-content" style={{ flex: 1 }}>{children}</KeyboardGeometry>
  </Container>;
}

/** Outside the remounted navigator so the diagnostic controls remain available when switching variants. */
export function KeyboardDiagnosticPanel({ currentScreen }: Readonly<{ currentScreen: () => string | null }>) {
  if (FIELD_DIAGNOSTICS) return <FieldDiagnosticPanel currentScreen={currentScreen} />;
  if (!KEYBOARD_COMPARISON) return null;
  return <Panel />;
}

function Panel() {
  const { palette } = usePrototypeTheme();
  const colors = palette.tokens;
  const config = useSyncExternalStore(keyboardDiagnostics.subscribe, keyboardDiagnostics.snapshot);
  const [expanded, setExpanded] = useState(false);
  const [message, setMessage] = useState("");
  const previous = useRef(AppState.currentState);
  const recordEnd = (height: number, progress: number) => keyboardDiagnostics.record("animation-end", { height, progress });
  useKeyboardHandler({ onEnd: (event) => { "worklet"; scheduleOnRN(recordEnd, event.height, event.progress); } }, []);
  useEffect(() => {
    const { width, height, scale, fontScale } = Dimensions.get("screen");
    keyboardDiagnostics.record("environment", { os: Platform.OS, version: Platform.Version,
      model: Platform.OS === "android" ? Platform.constants.Model : "", width, height, scale, fontScale });
    const pending = new Set<ReturnType<typeof setTimeout>>();
    const sample = () => {
      keyboardDiagnostics.record("snapshot", { appState: AppState.currentState, rnVisible: Keyboard.isVisible(),
        rnHeight: Keyboard.metrics()?.height ?? 0, controllerVisible: KeyboardController.isVisible(), controllerHeight: KeyboardController.state().height,
        inputFocused: TextInput.State.currentlyFocusedInput() !== null, ...keyboardDiagnostics.snapshot() });
      TextInput.State.currentlyFocusedInput()?.measureInWindow((x, y, width, height) => {
        keyboardDiagnostics.record("focused-input", { x, y, width, height });
      });
      keyboardDiagnostics.sample();
    };
    const later = () => {
      for (const delay of [100, 500, 1500]) {
        const timer = setTimeout(() => { pending.delete(timer); sample(); }, delay);
        pending.add(timer);
      }
    };
    const subs = [
      ...(["keyboardWillShow", "keyboardDidShow", "keyboardWillHide", "keyboardDidHide"] as const).map((event) =>
        KeyboardEvents.addListener(event, (data) => { keyboardDiagnostics.record(`controller-${event}`, { height: data.height }); later(); })),
      ...(["keyboardDidShow", "keyboardDidHide"] as const).map((event) => Keyboard.addListener(event, (data) => {
        keyboardDiagnostics.record(`rn-${event}`, { height: data.endCoordinates.height }); later();
      })),
      AppState.addEventListener("change", (state) => {
        keyboardDiagnostics.record("app-state", { from: previous.current, to: state });
        if (previous.current === "active" && state !== "active" && keyboardDiagnostics.snapshot().closeOnBackground) {
          Keyboard.dismiss();
          keyboardDiagnostics.record("dismiss-on-background");
        }
        previous.current = state;
        later();
      }),
      AppState.addEventListener("focus", () => { keyboardDiagnostics.record("window-focus"); later(); }),
      AppState.addEventListener("blur", () => { keyboardDiagnostics.record("window-blur"); later(); }),
    ];
    const unregister = keyboardDiagnostics.register(() => keyboardDiagnostics.record("visibility-cache", {
      rnVisible: Keyboard.isVisible(), controllerVisible: KeyboardController.isVisible(),
    }));
    sample();
    return () => { subs.forEach((sub) => sub.remove()); pending.forEach(clearTimeout); unregister(); };
  }, []);
  const share = async () => {
    try {
      keyboardDiagnostics.sample();
      const file = new File(Paths.cache, `keyboard-diagnostic-${Date.now()}.json`);
      file.write(keyboardDiagnostics.report());
      await Sharing.shareAsync(file.uri, { mimeType: "application/json", dialogTitle: "Диагностика клавиатуры" });
    } catch { setMessage("Не удалось отправить журнал"); }
  };
  const button = (label: string, action: () => void) => <Pressable accessibilityRole="button" accessibilityLabel={label}
    onPress={action} style={[styles.button, { borderColor: colors.border }]}><Text style={{ color: colors.textPrimary }}>{label}</Text></Pressable>;
  return <View style={[styles.panel, { backgroundColor: colors.surface, borderColor: colors.border }]}>
    {button(expanded ? "Закрыть KBD" : "KBD диагностика", () => setExpanded(!expanded))}
    {expanded ? <>
      <Text style={{ color: colors.textSecondary }}>Смена варианта перезапустит текущий экран. Сначала закончите ввод.</Text>
      {button(`Вариант: ${config.variant}`, () => { Keyboard.dismiss(); keyboardDiagnostics.configure({ variant: config.variant === "current" ? "standard" : "current" }); })}
      {button(`Закрывать в фоне: ${config.closeOnBackground ? "да" : "нет"}`, () => keyboardDiagnostics.configure({ closeOnBackground: !config.closeOnBackground }))}
      {button("Снимок KBD", () => { keyboardDiagnostics.record("manual-snapshot"); keyboardDiagnostics.sample(); })}
      {button("Отправить журнал KBD", () => { void share(); })}
      {message ? <Text style={{ color: colors.textPrimary }}>{message}</Text> : null}
    </> : null}
  </View>;
}

const styles = StyleSheet.create({
  panel: { position: "absolute", top: 40, right: 8, maxWidth: 300, borderWidth: 1, borderRadius: 8, padding: 4, gap: 4, zIndex: 10000 },
  button: { minHeight: 36, justifyContent: "center", borderWidth: 1, borderRadius: 6, padding: 6 },
});
