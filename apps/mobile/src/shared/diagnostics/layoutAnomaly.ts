interface Bounds { y: number; height: number; shown: boolean }
export interface NativeLayout {
  focused: boolean;
  imeVisible: boolean | null;
  navigationHeightPx: number | null;
  window: Bounds;
  views: { "unified-bottom-panel"?: Bounds; "rest-panel-area"?: Bounds };
}

export function layoutAnomaly(layout: NativeLayout, timers: unknown, scale: number) {
  if (!layout.focused || layout.imeVisible !== false) return null;
  const panel = layout.views["unified-bottom-panel"];
  if (!panel?.shown || panel.height === 0) return null;
  const area = layout.views["rest-panel-area"];
  if (timers === 0 && area?.shown && area.height > scale) return "empty-timer-area";
  const gap = layout.window.y + layout.window.height - panel.y - panel.height - (layout.navigationHeightPx ?? 0);
  return gap > 48 * scale ? "gap-below-panel" : null;
}
