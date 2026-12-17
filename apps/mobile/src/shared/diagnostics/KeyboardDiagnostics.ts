import { keyboardDiagnosticMode } from "./keyboardDiagnosticMode.ts";

/** Explicit diagnostic builds only. Never records input text, client IDs or exercise names. */
export const KEYBOARD_COMPARISON = keyboardDiagnosticMode === "comparison";
export const FIELD_DIAGNOSTICS = keyboardDiagnosticMode === "field";
export const KEYBOARD_DIAGNOSTICS = KEYBOARD_COMPARISON || FIELD_DIAGNOSTICS;
export type KeyboardVariant = "current" | "standard";
type Config = Readonly<{ variant: KeyboardVariant; closeOnBackground: boolean }>;
type Entry = Readonly<{ at: number; event: string; data: Readonly<Record<string, string | number | boolean | null>> }>;
let config: Config = { variant: "current", closeOnBackground: false };
const entries: Entry[] = [];
const lastLayout = new Map<string, Entry>();
const layoutListeners = new Set<() => void>();
const listeners = new Set<() => void>();
const samplers = new Set<() => void>();

export const keyboardDiagnostics = {
  snapshot: (): Config => config,
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  configure(patch: Partial<Config>) {
    if (!KEYBOARD_DIAGNOSTICS) return;
    config = { ...config, ...patch };
    this.record("configuration", config);
    listeners.forEach((listener) => listener());
  },
  record(event: string, data: Entry["data"] = {}) {
    if (!KEYBOARD_DIAGNOSTICS) return;
    const entry = { at: Date.now(), event, data };
    if (FIELD_DIAGNOSTICS && ["window-ime", "bottom-panel", "timer-state", "timer-layout", "root-layout"].includes(event)) {
      lastLayout.set(event, entry);
      if (event === "timer-state" && data.count === 0) lastLayout.delete("timer-layout");
      layoutListeners.forEach(listener => listener());
    }
    entries.push(entry);
    if (entries.length > 2000) entries.shift();
    console.info("[keyboard-probe]", JSON.stringify(entry));
  },
  register(sample: () => void) { samplers.add(sample); return () => { samplers.delete(sample); }; },
  sample() { samplers.forEach((sample) => sample()); },
  observeLayout(listener: () => void) { layoutListeners.add(listener); return () => { layoutListeners.delete(listener); }; },
  timerCount() { return lastLayout.get("timer-state")?.data.count; },
  report() { return JSON.stringify({ format: 1, config, events: entries }, null, 2); },
  fieldReport() { return { format: 2, latestLayout: Object.fromEntries(lastLayout), events: entries.slice() }; },
};
