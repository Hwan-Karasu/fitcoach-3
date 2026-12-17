import { useSyncExternalStore } from "react";
import { useKeyboardState } from "react-native-keyboard-controller";
import { keyboardDiagnostics, KEYBOARD_COMPARISON } from "../../shared/diagnostics/KeyboardDiagnostics.ts";
import { useWindowImeVisible } from "../../shared/ui/components/KeyboardInsetView.tsx";

function useDiagnosticVisibility(): boolean {
  const config = useSyncExternalStore(keyboardDiagnostics.subscribe, keyboardDiagnostics.snapshot);
  const controllerVisible = useKeyboardState((state) => state.isVisible);
  const windowVisible = useWindowImeVisible();
  return config.variant === "standard" ? controllerVisible : windowVisible;
}

export const useKeyboardVisible = KEYBOARD_COMPARISON ? useDiagnosticVisibility : useWindowImeVisible;
