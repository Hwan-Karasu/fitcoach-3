import assert from "node:assert/strict";
import test from "node:test";
import { keyboardOverlap } from "../apps/mobile/src/shared/ui/components/keyboardInsetRules.ts";
import { layoutAnomaly } from "../apps/mobile/src/shared/diagnostics/layoutAnomaly.ts";

test("field diagnostics distinguish the two observed vivo gaps from a visible keyboard or timer", () => {
  const panel = { y: 2293, height: 479, shown: true };
  const snapshot = { focused: true, imeVisible: false, navigationHeightPx: 0, window: { y: 0, height: 2772, shown: true },
    views: { "unified-bottom-panel": panel, "rest-panel-area": { y: 2318, height: 287, shown: true } } };
  assert.equal(layoutAnomaly(snapshot, 0, 3.5), "empty-timer-area");
  assert.equal(layoutAnomaly(snapshot, 1, 3.5), null);
  assert.equal(layoutAnomaly({ ...snapshot, focused: false }, 0, 3.5), null);
  const shortened = { ...snapshot, views: { "unified-bottom-panel": { ...panel, y: 1687, height: 192 } } };
  assert.equal(layoutAnomaly(shortened, 0, 3.5), "gap-below-panel");
  assert.equal(layoutAnomaly({ ...shortened, imeVisible: true }, 0, 3.5), null);
});

test("a hidden IME releases the entire viewport even if its last frame still has a height", () => {
  const shown = { visible: true, keyboardHeight: 280, spaceBelow: 24 };
  assert.equal(keyboardOverlap(shown), 256);
  assert.equal(keyboardOverlap({ ...shown, visible: false }), 0);
  assert.equal(keyboardOverlap({ ...shown, keyboardHeight: 310 }), 286);
});

test("reserve only the part of the window not already resized by Android", () => {
  assert.equal(keyboardOverlap({ visible: true, keyboardHeight: 280, spaceBelow: 280 }), 0);
  assert.equal(keyboardOverlap({ visible: true, keyboardHeight: 280, spaceBelow: 320 }), 0);
  assert.equal(keyboardOverlap({ visible: true, keyboardHeight: 280, spaceBelow: 0 }), 280);
  assert.equal(keyboardOverlap({ visible: true, keyboardHeight: 0, spaceBelow: 0 }), 0);
});

test("the sheet reserves its navigation inset once with or without a visible keyboard", () => {
  const keyboard = { visible: true, keyboardHeight: 280, spaceBelow: 0 };
  assert.equal(keyboardOverlap(keyboard, 48), 232);
  assert.equal(keyboardOverlap({ ...keyboard, spaceBelow: 260 }, 48), 0);
  assert.equal(keyboardOverlap({ ...keyboard, visible: false }, 48), 0);
});
