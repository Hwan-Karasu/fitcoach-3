/** KBD-RESUME-2: emulator-only synthetic diary rehearsal. Start in a workout; never targets a physical phone. */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [label = "current", field = "Повторы", scenario = "switch", countText = "20"] = process.argv.slice(2);
if (!["switch", "lock"].includes(scenario) || !/^[a-z0-9-]+$/.test(label)) throw new Error("INVALID_ARGUMENTS");
if (!["Повторы", "Вес, кг", "Заметка о выполнении"].includes(field)) throw new Error("INVALID_FIELD");
const count = Number(countText);
if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error("INVALID_COUNT");
const dir = resolve("artifacts/keyboard-resume", `${label}-${scenario}-${field === "Повторы" ? "reps" : field === "Вес, кг" ? "load" : "note"}`);
mkdirSync(dir, { recursive: true });
const adb = (...args: string[]) => execFileSync("adb", ["-s", "emulator-5554", ...args], { encoding: "utf8", timeout: 25000, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
type Node = { text: string; desc: string; x: number; y: number; focused: boolean; input: boolean };
function dump(): Node[] {
  if (!adb("shell", "uiautomator", "dump", "/sdcard/keyboard-probe.xml").includes("dumped to")) throw new Error("UI_DUMP_FAILED");
  const xml = adb("shell", "cat", "/sdcard/keyboard-probe.xml");
  if (!xml.includes("TimerTest")) throw new Error("SYNTHETIC_CLIENT_REQUIRED");
  return [...xml.matchAll(/<node\b([^>]+)>/g)].map((m) => {
    const attrs = Object.fromEntries([...m[1]!.matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
    const [a, b, c, d] = (attrs.bounds!.match(/\d+/g) ?? []).map(Number) as [number, number, number, number];
    return { text: attrs.text!, desc: attrs["content-desc"]!, x: (a + c) / 2, y: (b + d) / 2,
      focused: attrs.focused === "true", input: attrs.class === "android.widget.EditText" };
  });
}
const tap = (node: Node) => adb("shell", "input", "tap", String(Math.round(node.x)), String(Math.round(node.y)));
const imeVisible = () => /mInputShown=true/.test(adb("shell", "dumpsys", "input_method"));
async function findField(): Promise<Node> {
  for (let attempt = 0; attempt < 16; attempt++) {
    const nodes = dump();
    const node = nodes.find((n) => n.input && n.desc === field && n.y > 200 && n.y < 1020);
    if (node) return node;
    const note = field === "Заметка о выполнении" ? nodes.find((n) => n.desc === "Добавить заметку о выполнении" && n.y > 200 && n.y < 1020) : undefined;
    if (note) { tap(note); await sleep(400); continue; }
    // Stay inside the diary even when a stale keyboard inset shrinks its viewport.
    adb("shell", "input", "swipe", "350", "600", "350", "250", "300");
    await sleep(350);
  }
  throw new Error("INPUT_NOT_FOUND: " + field);
}
type ProbeEvent = { at: number; event: string; data: Record<string, unknown> };
function events(): ProbeEvent[] {
  return adb("logcat", "-d", "-s", "ReactNativeJS:I").split("\n").filter((line) => line.includes("[keyboard-probe]"))
    .flatMap((line) => { const start = line.indexOf('{"at":'); if (start < 0) return []; try { return [JSON.parse(line.slice(start).replace(/'\s*$/, "")) as ProbeEvent]; } catch { return []; } });
}
const rows: object[] = [];
for (let i = 0; i < count; i++) {
  const startedAt = Date.now();
  if (imeVisible()) { adb("shell", "input", "keyevent", "4"); await sleep(300); }
  const node = await findField();
  tap(node); await sleep(500);
  if (!imeVisible()) throw new Error("KEYBOARD_DID_NOT_OPEN");
  adb("shell", "input", "keyevent", "123");
  if (node.text.length) adb("shell", "input", "keyevent", ...Array<string>(node.text.length).fill("67"));
  const typed = field === "Заметка о выполнении" ? `kbd${i}` : String(10 + i);
  adb("shell", "input", "text", typed);
  // No debounce wait: background immediately after the synthetic edit.
  if (scenario === "lock") {
    adb("shell", "input", "keyevent", "223"); await sleep(550);
    adb("shell", "input", "keyevent", "224"); adb("shell", "wm", "dismiss-keyguard");
  } else {
    adb("shell", "am", "start", "-a", "android.settings.SETTINGS"); await sleep(550);
    adb("shell", "am", "start", "-n", "com.fitcoach.v3/.MainActivity");
  }
  await sleep(1800);
  const nativeIme = adb("shell", "dumpsys", "input_method");
  const systemIme = /mInputShown=true/.test(nativeIme);
  const systemInputViewShown = /mIsInputViewShown=true/.test(nativeIme);
  const nativeWindows = adb("shell", "dumpsys", "window");
  const nativeInsets = nativeWindows.match(/InsetsSource [^\r\n]*\btype=ime\b[^\r\n]*\bvisible=(true|false)/);
  if (!nativeInsets) throw new Error("SYSTEM_IME_INSETS_REQUIRED");
  const nativeInsetsVisible = nativeInsets[1] === "true";
  const trace = events().filter((event) => event.at >= startedAt);
  const last = (name: string) => [...trace].reverse().find((e) => e.event === name)?.data;
  const geometry = last("geometry");
  const snapshot = last("snapshot");
  const inset = last("window-ime") ?? last("custom-inset");
  if (!geometry || !snapshot) throw new Error("FRESH_DIAGNOSTIC_SAMPLES_REQUIRED");
  const remainingBlank = !nativeInsetsVisible && Number(geometry.height) < 630;
  const nodes = dump();
  const valueFound = nodes.some((n) => n.input && n.desc === field && (field === "Заметка о выполнении" ? n.text.includes(typed) : n.text === typed));
  rows.push({ iteration: i + 1, systemIme, systemInputViewShown, nativeInsetsVisible, geometry, snapshot, inset: label.startsWith("current") ? inset : undefined, remainingBlank, valueFound });
  writeFileSync(resolve(dir, "results.json"), JSON.stringify(rows, null, 2));
  writeFileSync(resolve(dir, "events.json"), JSON.stringify(trace, null, 2));
  if (remainingBlank || !valueFound || i === 0 || i === count - 1) {
    const png = execFileSync("adb", ["-s", "emulator-5554", "exec-out", "screencap", "-p"], { timeout: 15000, windowsHide: true });
    writeFileSync(resolve(dir, `iteration-${i + 1}.png`), png);
    writeFileSync(resolve(dir, `system-${i + 1}.txt`), nativeWindows);
    writeFileSync(resolve(dir, `ime-${i + 1}.txt`), nativeIme);
    writeFileSync(resolve(dir, `events-${i + 1}.json`), JSON.stringify(trace, null, 2));
  }
  console.log(JSON.stringify({ label, scenario, field, iteration: i + 1, systemIme, remainingBlank, valueFound }));
  if (!valueFound) throw new Error("INPUT_VALUE_NOT_VISIBLE_AFTER_RETURN");
}
