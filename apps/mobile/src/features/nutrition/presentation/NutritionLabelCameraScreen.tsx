import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { CameraView, useCameraPermissions, type FlashMode } from "expo-camera";
import { launchImageLibraryAsync } from "expo-image-picker";
import { ArrowLeft, Image as ImageIcon, Zap, ZapOff } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePrototypeTheme } from "../../../shared/ui/theme/PrototypeThemeProvider.tsx";
import { fonts } from "../../../shared/ui/theme/typography.ts";
import type { NutritionPhoto } from "../domain/NutritionPhoto.ts";

export const SCANNER_CAMERA_COLORS = { background: "#03101D", text: "#FFFFFF", secondary: "#C3CDD6", overlay: "#00000055" } as const;

export function NutritionLabelCameraScreen({ onClose, onPhoto }: Readonly<{
  onClose: () => void; onPhoto: (photo: NutritionPhoto, cameraOwned: boolean) => void;
}>) {
  const insets = useSafeAreaInsets();
  const colors = usePrototypeTheme().palette.tokens;
  const accent = colors.accentFill;
  const camera = useRef<CameraView | null>(null);
  const [permission, requestPermission, refreshPermission] = useCameraPermissions();
  const [active, setActive] = useState(AppState.currentState !== "background" && AppState.currentState !== "inactive");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [flash, setFlash] = useState<FlashMode>("off");
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const asked = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const listener = AppState.addEventListener("change", (state) => {
      setActive(state === "active");
      if (state !== "active") setReady(false);
      if (state === "active") void refreshPermission().catch(() => undefined);
    });
    return () => { alive.current = false; listener.remove(); };
  }, [refreshPermission]);
  useEffect(() => {
    if (permission === null || permission.status !== "undetermined" || asked.current) return;
    asked.current = true;
    void requestPermission().catch(() => { if (alive.current) setError("Не удалось запросить доступ к камере."); });
  }, [permission, requestPermission]);
  const capture = async () => {
    if (lock.current || !ready || camera.current === null) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      const photo = await camera.current.takePictureAsync({ quality: 1, exif: false, skipProcessing: false });
      if (photo === undefined) throw new Error("OCR_IMAGE_INVALID");
      // Also deliver late camera files to their owning session for cleanup after closing.
      onPhoto(photo, true);
    } catch {
      if (alive.current) setError("Не удалось сделать снимок. Попробуйте ещё раз или выберите фото из галереи.");
    } finally { lock.current = false; if (alive.current) setBusy(false); }
  };
  const gallery = async () => {
    if (lock.current) return;
    lock.current = true; setPicking(true); setReady(false); setError(null);
    try {
      const result = await launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: false, quality: 1, exif: false, base64: false });
      if (alive.current && !result.canceled && result.assets[0] !== undefined) onPhoto(result.assets[0], false);
    } catch {
      if (alive.current) setError("Не удалось открыть галерею. Попробуйте ещё раз.");
    } finally { lock.current = false; if (alive.current) setPicking(false); }
  };
  const flashTitle = flash === "auto" ? "авто" : flash === "on" ? "включена" : "выключена";
  return <View style={[styles.screen, { paddingBottom: Math.max(insets.bottom, 16) }]}>
    <View style={{ height: insets.top, backgroundColor: colors.canvas }} />
    <View style={styles.top}>
      <Pressable accessibilityRole="button" accessibilityLabel="Закрыть сканер" onPress={onClose} style={styles.iconButton}><ArrowLeft size={28} color={SCANNER_CAMERA_COLORS.text} /></Pressable>
      <Text accessibilityRole="header" style={styles.title}>Сканировать КБЖУ</Text>
      <View style={styles.iconButton} />
    </View>
    <Text style={styles.hint}>Снимите пищевую ценность вместе с заголовком «в 100 г», «на 100 мл» или «на порцию».</Text>
    <View style={styles.cameraArea}>
      {permission?.granted && active && !picking ? <CameraView ref={camera} style={StyleSheet.absoluteFill} facing="back" mode="picture" flash={flash}
        onCameraReady={() => setReady(true)} onMountError={() => { setReady(false); setError("Камера недоступна. Выберите фото из галереи или повторите попытку."); }} />
        : <View style={styles.permission}>
          {permission === null || picking ? <ActivityIndicator color={SCANNER_CAMERA_COLORS.text} /> : <>
            <Text style={styles.permissionText}>{permission.granted ? "Камера приостановлена" : "Разрешите доступ к камере или выберите фото из галереи."}</Text>
            {!permission.granted ? <Pressable accessibilityRole="button" style={styles.permissionButton} onPress={() => {
              if (permission.canAskAgain) void requestPermission().catch(() => setError("Не удалось запросить доступ к камере."));
              else void Linking.openSettings().catch(() => setError("Не удалось открыть настройки устройства."));
            }}><Text style={styles.permissionButtonText}>{permission.canAskAgain ? "Разрешить камеру" : "Открыть настройки"}</Text></Pressable> : null}
          </>}
        </View>}
      <View pointerEvents="none" style={styles.guide}>
        <View style={styles.guideFrame}>{permission?.granted && active && !picking && !ready && error === null
          ? <ActivityIndicator color={SCANNER_CAMERA_COLORS.text} /> : null}</View>
        <Text style={styles.guideText}>Держите телефон ровно · избегайте бликов</Text>
      </View>
    </View>
    {error !== null ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    <View style={styles.controls}>
      <Pressable accessibilityRole="button" accessibilityLabel="Выбрать этикетку из галереи" disabled={busy || picking} onPress={() => { void gallery(); }} style={styles.control}>
        <ImageIcon size={30} color={SCANNER_CAMERA_COLORS.text} /><Text style={styles.controlText}>Галерея</Text>
      </Pressable>
      <Pressable testID="nutrition-label-shutter" accessibilityRole="button" accessibilityLabel="Сделать снимок этикетки" accessibilityState={{ disabled: !ready || busy || picking }}
        disabled={!ready || busy || picking} onPress={() => { void capture(); }} style={[styles.shutter, { borderColor: accent, opacity: ready && !busy ? 1 : 0.45 }]}>
        <View style={[styles.shutterFill, { backgroundColor: accent }]}>{busy ? <ActivityIndicator color={SCANNER_CAMERA_COLORS.text} /> : null}</View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={`Вспышка: ${flashTitle}`} disabled={busy} onPress={() => setFlash(flash === "off" ? "auto" : flash === "auto" ? "on" : "off")} style={styles.control}>
        {flash === "off" ? <ZapOff size={28} color={SCANNER_CAMERA_COLORS.text} /> : <Zap size={28} color={SCANNER_CAMERA_COLORS.text} />}
        <Text style={styles.controlText}>{flash === "auto" ? "Авто" : flash === "on" ? "Вкл." : "Выкл."}</Text>
      </Pressable>
    </View>
    <Pressable accessibilityRole="button" onPress={onClose} style={styles.manual}><Text style={styles.controlText}>Ввести вручную</Text></Pressable>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: SCANNER_CAMERA_COLORS.background },
  top: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingTop: 4 },
  iconButton: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, color: SCANNER_CAMERA_COLORS.text, fontFamily: fonts.bold, fontSize: 20, textAlign: "center" },
  hint: { color: SCANNER_CAMERA_COLORS.secondary, fontFamily: fonts.medium, fontSize: 14, lineHeight: 21, textAlign: "center", paddingHorizontal: 24, paddingBottom: 20, paddingTop: 8 },
  cameraArea: { flex: 1, minHeight: 140, backgroundColor: "#12202B", overflow: "hidden" },
  permission: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 16 },
  permissionText: { color: SCANNER_CAMERA_COLORS.text, fontFamily: fonts.medium, fontSize: 16, textAlign: "center" },
  permissionButton: { paddingHorizontal: 20, paddingVertical: 14, borderRadius: 16, backgroundColor: SCANNER_CAMERA_COLORS.text },
  permissionButtonText: { color: SCANNER_CAMERA_COLORS.background, fontFamily: fonts.bold, fontSize: 14 },
  guide: { ...StyleSheet.absoluteFill, padding: 24, justifyContent: "space-between" },
  guideFrame: { flex: 1, borderRadius: 16, borderWidth: 1, borderColor: "#FFFFFF77", justifyContent: "center", alignItems: "center" },
  guideText: { alignSelf: "center", color: SCANNER_CAMERA_COLORS.text, backgroundColor: SCANNER_CAMERA_COLORS.overlay, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, fontSize: 11, fontFamily: fonts.medium, marginTop: 12 },
  controls: { flexDirection: "row", alignItems: "center", justifyContent: "space-around", paddingVertical: 26, paddingHorizontal: 16 },
  control: { width: 76, minHeight: 60, gap: 6, alignItems: "center", justifyContent: "center" },
  controlText: { color: SCANNER_CAMERA_COLORS.secondary, fontFamily: fonts.medium, fontSize: 12 },
  shutter: { width: 82, height: 82, borderWidth: 4, borderRadius: 41, alignItems: "center", justifyContent: "center" },
  shutterFill: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center" },
  manual: { alignItems: "center", justifyContent: "center", minHeight: 44 },
  error: { color: SCANNER_CAMERA_COLORS.text, fontFamily: fonts.medium, fontSize: 13, lineHeight: 19, paddingHorizontal: 20, paddingTop: 12 },
});
