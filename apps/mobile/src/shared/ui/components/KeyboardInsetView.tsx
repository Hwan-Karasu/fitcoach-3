import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View, type NativeSyntheticEvent, type StyleProp, type ViewProps, type ViewStyle } from "react-native";
import { requireNativeView } from "expo";
import { FIELD_DIAGNOSTICS, keyboardDiagnostics } from "../../diagnostics/KeyboardDiagnostics.ts";

import { keyboardOverlap, type WindowImeGeometry } from "./keyboardInsetRules.ts";
const WindowIme = Platform.OS === "android"
  ? requireNativeView<ViewProps & { onImeChange: (event: NativeSyntheticEvent<WindowImeGeometry>) => void }>("WindowIme") : null;
const Visible = createContext(false);
export const useWindowImeVisible = () => useContext(Visible);

/** Android reports the overlap in this window, even after a hide without an animation. */
export function KeyboardInsetView({ children, style, reservedBottom = 0, pointerEvents }: Readonly<{
  children: ReactNode; style?: StyleProp<ViewStyle>; reservedBottom?: number; pointerEvents?: ViewProps["pointerEvents"];
}>) {
  const [ime, setIme] = useState<WindowImeGeometry>({ visible: false, keyboardHeight: 0, spaceBelow: 0 });
  const update = useCallback((event: NativeSyntheticEvent<WindowImeGeometry>) => {
    const { visible, keyboardHeight, spaceBelow } = event.nativeEvent;
    setIme({ visible, keyboardHeight, spaceBelow });
    keyboardDiagnostics.record("window-ime", { visible, overlap: keyboardOverlap(event.nativeEvent, reservedBottom), keyboardHeight, spaceBelow });
  }, [reservedBottom]);

  return <Visible.Provider value={ime.visible}>
    <View style={style} pointerEvents={pointerEvents}>
      <View pointerEvents={pointerEvents} style={[styles.content, { marginBottom: keyboardOverlap(ime, reservedBottom) }]} onLayout={FIELD_DIAGNOSTICS ? event => {
        const { y, height } = event.nativeEvent.layout;
        keyboardDiagnostics.record("root-layout", { y, height });
      } : undefined}>{children}</View>
      {WindowIme === null ? null : <WindowIme accessible={false} importantForAccessibility="no" pointerEvents="none" style={styles.marker} onImeChange={update} />}
    </View>
  </Visible.Provider>;
}

const styles = StyleSheet.create({
  content: { flex: 1 },
  marker: { position: "absolute", bottom: 0, left: 0, width: 1, height: 1 },
});
