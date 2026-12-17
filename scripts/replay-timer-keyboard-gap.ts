/** Replay on the synthetic timer36 AVD, launched on port 5562 in read-only mode. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";

const adb = (...args: string[]) => execFileSync("adb", ["-s", "emulator-5562", ...args],
  { encoding: "utf8", timeout: 25_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
const input = (...args: string[]) => adb("shell", "input", ...args);
const tap = (x: number, y: number) => input("tap", String(Math.round(x)), String(Math.round(y)));
assert.match(adb("emu", "avd", "name"), /^timer36\s/);
assert.match(adb("shell", "wm", "size"), /720x1280\s*$/);
assert.match(adb("shell", "wm", "density"), /320\s*$/);
const build = adb("shell", "dumpsys", "package", "com.fitcoach.v3").match(/versionCode=(\d+)/)?.[1];
assert.ok(build === "70" || build === "71");

function nodes(allowWorkoutExit = false) {
  let xml = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    xml = adb("exec-out", "uiautomator", "dump", "/dev/tty");
    if ((xml.includes("TimerTest") || (allowWorkoutExit && xml.includes("Завершить тренировку?"))) && xml.includes("</hierarchy>")) break;
  }
  assert.ok((xml.includes("TimerTest") || (allowWorkoutExit && xml.includes("Завершить тренировку?"))) && xml.includes("</hierarchy>"), "synthetic client screen required");
  return [...xml.matchAll(/<node\b([^>]+)>/g)].map(match => {
    const attrs = Object.fromEntries([...match[1]!.matchAll(/([\w-]+)="([^"]*)"/g)].map(attr => [attr[1], attr[2]]));
    const [left, top, right, bottom] = attrs.bounds!.match(/-?\d+/g)!.map(Number) as [number, number, number, number];
    return { attrs, top, bottom, x: (left + right) / 2, y: (top + bottom) / 2 };
  });
}

async function control(prefix: string, scroll = false) {
  for (let attempt = 0; attempt < (scroll ? 5 : 1); attempt++) {
    const node = nodes().find(n => n.bottom - n.top > 25 && n.attrs["content-desc"]!.startsWith(prefix));
    if (node) return node;
    if (scroll) { input("swipe", "350", "930", "350", "300", "350"); await wait(450); }
  }
  throw new Error("Control not found: " + prefix);
}
async function click(prefix: string, scroll = false) {
  const node = await control(prefix, scroll);
  tap(node.x, node.y);
  await wait(500);
}

function windowState() {
  const windows = adb("shell", "dumpsys", "window");
  assert.match(windows, /mCurrentFocus=[^\n]*com\.fitcoach\.v3/);
  const ime = windows.match(/InsetsSource [^\n]*?type=ime frame=\[\d+,(\d+)\][^\n]*?visible=(true|false)/);
  const stack = adb("shell", "dumpsys", "activity", "top").match(/com\.swmansion\.rnscreens\.ScreenStack\{[^\n]*? 0,0-720,(\d+)/);
  assert.ok(ime && stack, "system geometry unavailable");
  return { keyboard: ime[2] === "true", keyboardTop: Number(ime[1]), stackBottom: Number(stack[1]) };
}
function panel() {
  const screen = nodes();
  const footer = screen.find(n => n.attrs["resource-id"] === "unified-bottom-panel");
  assert.ok(footer, "navigation panel unavailable");
  const slot = screen.find(n => n.attrs["resource-id"] === "rest-panel-area");
  return { top: footer.top, bottom: footer.bottom, timerHeight: slot ? slot.bottom - slot.top : 0,
    timerControls: screen.some(n => n.attrs["content-desc"]?.includes("таймеры отдыха")) };
}

adb("shell", "am", "force-stop", "com.fitcoach.v3");
adb("shell", "am", "start", "-W", "-n", "com.fitcoach.v3/.MainActivity");
await wait(1400);
await click("Открыть карточку клиента: TimerTest");
const programsBefore = panel();
await click("TimerRegression. Простая");
await click("Тренировка 1,", true);
const field = await control("Повторы", true);
const before = panel();
assert.ok(!before.timerControls && before.timerHeight === 0);
tap(field.x, field.y);
await wait(450);
input("keycombination", "KEYCODE_CTRL_LEFT", "KEYCODE_A");
input("keyevent", "KEYCODE_DEL");
input("keyevent", "4");
await wait(1050);
const cleared = await control("Повторы");
tap(cleared.x, cleared.y);
await wait(400);
input("text", "12");
input("keyevent", "4");
await wait(1100);
const running = windowState();
assert.ok(!running.keyboard && before.top - running.stackBottom > 100, "timer did not open");
// Single expanded timer on this 320 dpi AVD. Keep the IME open across the four-second finished banner.
for (let i = 0; i < 6; i++) { tap(52, running.stackBottom + 144); await wait(100); }
tap(cleared.x, cleared.y);
await wait(550);
const opened = windowState();
assert.ok(opened.keyboard && Math.abs(opened.stackBottom - opened.keyboardTop) < 5, "keyboard did not open over the timer");
await wait(6500);
assert.ok(windowState().keyboard, "keyboard closed before measurement");
input("keyevent", "4");
await wait(750);
const closed = windowState();
assert.equal(closed.keyboard, false);
const after = panel();
assert.equal(after.timerControls, false, "last timer still running");
await click("Назад");
const keepInProgress = nodes(true).find(n => n.attrs["content-desc"] === "Нет");
if (keepInProgress) { tap(keepInProgress.x, keepInProgress.y); await wait(500); }
await click("Назад");
const programsAfter = panel();
const result = { build, before, running, opened, closed, after, programsBefore, programsAfter };
mkdirSync("artifacts/keyboard-resume", { recursive: true });
writeFileSync(`artifacts/keyboard-resume/timer-replay-${build}.json`, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result));
assert.deepEqual(after, before, "workout keeps empty space after the timer");
assert.deepEqual(programsAfter, programsBefore, "program list keeps empty space after the timer");
