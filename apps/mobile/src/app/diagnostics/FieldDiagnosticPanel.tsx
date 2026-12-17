import { useEffect, useRef, useState } from "react";
import { AppState, Dimensions, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { requireNativeModule } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { keyboardDiagnostics } from "../../shared/diagnostics/KeyboardDiagnostics.ts";
import { layoutAnomaly, type NativeLayout } from "../../shared/diagnostics/layoutAnomaly.ts";
import { usePrototypeTheme } from "../../shared/ui/theme/PrototypeThemeProvider.tsx";

const directory = () => new Directory(Paths.document, "layout-reports");
function savedReports(): File[] {
  const folder = directory();
  return folder.exists ? folder.list().filter((entry): entry is File => entry instanceof File && /^layout-\d+\.json$/.test(entry.name))
    .sort((a, b) => b.name.localeCompare(a.name)) : [];
}
const capture = () => requireNativeModule<{ captureLayout(): Promise<NativeLayout> }>("WindowIme").captureLayout();

function saveReport(at: number, reason: string, history: ReturnType<typeof keyboardDiagnostics.fieldReport>, nativeLayout: unknown) {
  const folder = directory();
  folder.create({ intermediates: true, idempotent: true });
  const file = new File(folder, `layout-${at}.json`);
  file.write(JSON.stringify({ markedAt: at, reason, nativeLayout, ...history }));
  const reports = savedReports();
  for (const older of reports.slice(3)) older.delete();
  return reports.slice(0, 3);
}

export function FieldDiagnosticPanel({ currentScreen }: Readonly<{ currentScreen: () => string | null }>) {
  const { palette: { tokens: colors } } = usePrototypeTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [status, setStatus] = useState("");
  const busy = useRef(false);
  useEffect(() => {
    let disposed = false;
    let revision = 0;
    let recorded: string | null = null;
    let timer: ReturnType<typeof setTimeout>;
    const check = async (token: number, pending?: string) => {
      if (AppState.currentState !== "active" || disposed) return;
      try {
        const layout = await capture();
        if (disposed || token !== revision || AppState.currentState !== "active") return;
        const reason = layoutAnomaly(layout, keyboardDiagnostics.timerCount(), Dimensions.get("screen").scale);
        if (!reason) { recorded = null; return; }
        if (reason === recorded) return;
        if (reason !== pending) { timer = setTimeout(() => { void check(token, reason); }, 500); return; }
        keyboardDiagnostics.record("auto-mark", { reason, screen: currentScreen() });
        setFiles(saveReport(Date.now(), reason, keyboardDiagnostics.fieldReport(), layout));
        recorded = reason;
      } catch { /* Manual capture remains available if the activity is transitioning. */ }
    };
    const schedule = () => {
      clearTimeout(timer);
      const token = ++revision;
      timer = setTimeout(() => { void check(token); }, 500);
    };
    const stop = keyboardDiagnostics.observeLayout(schedule);
    const subscriptions = [
      AppState.addEventListener("change", state => { keyboardDiagnostics.record("app-state", { state }); schedule(); }),
      AppState.addEventListener("focus", () => { keyboardDiagnostics.record("window-focus"); schedule(); }),
      AppState.addEventListener("blur", () => keyboardDiagnostics.record("window-blur")),
      ...(["keyboardDidShow", "keyboardDidHide"] as const).map(name =>
        Keyboard.addListener(name, event => { keyboardDiagnostics.record(name, { height: event.endCoordinates.height }); schedule(); })),
    ];
    schedule();
    return () => { disposed = true; clearTimeout(timer); stop(); subscriptions.forEach(subscription => subscription.remove()); };
  }, [currentScreen]);

  const refresh = () => {
    try { setFiles(savedReports()); } catch { setStatus("Не удалось прочитать сохранённые отчёты"); }
  };
  const mark = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const at = Date.now();
      const screen = Dimensions.get("screen");
      keyboardDiagnostics.record("manual-mark", { screen: currentScreen(), appState: AppState.currentState,
        inputFocused: TextInput.State.currentlyFocusedInput() !== null, rnVisible: Keyboard.isVisible(),
        rnHeight: Keyboard.metrics()?.height ?? 0, width: screen.width, height: screen.height, scale: screen.scale,
        android: Platform.Version, model: Platform.OS === "android" ? Platform.constants.Model : null });
      const history = keyboardDiagnostics.fieldReport();
      let nativeLayout: unknown;
      try { nativeLayout = await capture(); }
      catch { nativeLayout = { unavailable: true }; }
      setFiles(saveReport(at, "manual", history, nativeLayout));
      setStatus("Отчёт сохранён на телефоне");
    } catch { setStatus("Не удалось сохранить отчёт"); }
    finally { busy.current = false; }
  };
  const share = async (file: File) => {
    try { await Sharing.shareAsync(file.uri, { mimeType: "application/json", dialogTitle: "Отчёт о сбое" }); }
    catch { setStatus("Не удалось открыть меню отправки"); }
  };
  const button = (label: string, action: () => void, key = label) => <Pressable key={key} accessibilityRole="button" onPress={action}
    style={styles.button}><Text style={{ color: colors.accentInk }}>{label}</Text></Pressable>;
  return <View style={[styles.panel, { top: insets.top + 56, borderColor: colors.border, backgroundColor: colors.surface }]}>
    {button(open ? "Закрыть диагностику" : "Диагностика", () => { if (!open) { setStatus(""); refresh(); } setOpen(!open); })}
    {open && <>
      {button("Отметить баг", () => { void mark(); })}
      {status ? <Text accessibilityLiveRegion="polite" style={{ color: colors.textPrimary }}>{status}</Text> : null}
      {files.map(file => button(`Поделиться · ${new Date(Number(file.name.slice(7, -5))).toLocaleString("ru-RU")}`, () => { void share(file); }, file.name))}
    </>}
  </View>;
}

const styles = StyleSheet.create({
  panel: { position: "absolute", right: 4, zIndex: 10000, borderWidth: 1, borderRadius: 8, paddingHorizontal: 6 },
  button: { minHeight: 32, justifyContent: "center", alignItems: "center" },
});
