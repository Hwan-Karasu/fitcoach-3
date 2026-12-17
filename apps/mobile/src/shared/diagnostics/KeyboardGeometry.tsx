import { useEffect, useRef, type ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { KEYBOARD_DIAGNOSTICS, keyboardDiagnostics } from "./KeyboardDiagnostics.ts";

/** Measures actual screen geometry on demand, including after a background/foreground transition. */
export function KeyboardGeometry({ name, children, style }: Readonly<{ name: string; children: ReactNode; style?: StyleProp<ViewStyle> }>) {
  const ref = useRef<View>(null);
  useEffect(() => {
    if (!KEYBOARD_DIAGNOSTICS) return;
    return keyboardDiagnostics.register(() => ref.current?.measureInWindow((x, y, width, height) => {
      keyboardDiagnostics.record("geometry", { name, x, y, width, height });
    }));
  }, [name]);
  return <View ref={ref} collapsable={false} style={style} onLayout={() => keyboardDiagnostics.sample()}>{children}</View>;
}
