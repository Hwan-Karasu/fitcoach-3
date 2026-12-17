import { useMemo, useRef, useState } from "react";
import { Image, PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import { ArrowLeft, RotateCw } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppButton } from "../../../shared/ui/components/public.ts";
import { usePrototypeTheme } from "../../../shared/ui/theme/PrototypeThemeProvider.tsx";
import { fonts } from "../../../shared/ui/theme/typography.ts";
import { FULL_NUTRITION_CROP, fitNutritionPhoto, moveNutritionCrop, orientedNutritionSize, turnNutritionCrop, type NutritionCrop, type NutritionPhoto, type NutritionPhotoRotation } from "../domain/NutritionPhoto.ts";
import { SCANNER_CAMERA_COLORS } from "./NutritionLabelCameraScreen.tsx";

export function NutritionPhotoCropScreen({ photo, onBack, onUse }: Readonly<{
  photo: NutritionPhoto; onBack: () => void; onUse: (crop: NutritionCrop, rotation: NutritionPhotoRotation) => void;
}>) {
  const insets = useSafeAreaInsets();
  const colors = usePrototypeTheme().palette.tokens;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [crop, setCrop] = useState(FULL_NUTRITION_CROP);
  const [rotation, setRotation] = useState<NutritionPhotoRotation>(0);
  const fit = fitNutritionPhoto(orientedNutritionSize(photo, rotation), size.width, size.height);
  const image = orientedNutritionSize(fit, rotation);
  const rotate = () => {
    setRotation((current) => current === 270 ? 0 : current === 180 ? 270 : current === 90 ? 180 : 90);
    setCrop(turnNutritionCrop);
  };
  const latest = useRef({ crop, fit }); latest.current = { crop, fit };
  const handles = useMemo(() => {
    const create = (corner: "start" | "end") => {
      let start = FULL_NUTRITION_CROP;
      return PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => { start = latest.current.crop; },
        onPanResponderMove: (_, gesture) => {
          const image = latest.current.fit;
          if (image.width > 0 && image.height > 0) setCrop(moveNutritionCrop(start, corner, gesture.dx / image.width, gesture.dy / image.height));
        },
      }).panHandlers;
    };
    return { start: create("start"), end: create("end") };
  }, []);
  const box = { left: fit.x + crop.left * fit.width, top: fit.y + crop.top * fit.height,
    width: (crop.right - crop.left) * fit.width, height: (crop.bottom - crop.top) * fit.height };
  return <View style={[styles.screen, { paddingBottom: Math.max(insets.bottom, 16) }]}>
    <View style={{ height: insets.top, backgroundColor: colors.canvas }} />
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="Вернуться к камере" style={styles.back} onPress={onBack}><ArrowLeft size={28} color={SCANNER_CAMERA_COLORS.text} /></Pressable>
      <Text accessibilityRole="header" style={styles.title}>Обрежьте этикетку</Text><View style={styles.back} />
    </View>
    <Text style={styles.hint}>Потяните за углы рамки. Оставьте значения и заголовок «на 100 г» или «на порцию».</Text>
    <View style={styles.imageArea} onLayout={(event) => setSize(event.nativeEvent.layout)}>
      <Image source={{ uri: photo.uri }} style={{ position: "absolute", width: image.width, height: image.height,
        left: fit.x + (fit.width - image.width) / 2, top: fit.y + (fit.height - image.height) / 2,
        transform: [{ rotate: `${rotation}deg` }] }} resizeMode="contain" accessibilityLabel="Фотография этикетки для обрезки" />
      {fit.width > 0 ? <>
        <View pointerEvents="none" style={[styles.shade, { left: fit.x, top: fit.y, width: fit.width, height: crop.top * fit.height }]} />
        <View pointerEvents="none" style={[styles.shade, { left: fit.x, top: box.top + box.height, width: fit.width, height: (1 - crop.bottom) * fit.height }]} />
        <View pointerEvents="none" style={[styles.shade, { left: fit.x, top: box.top, width: crop.left * fit.width, height: box.height }]} />
        <View pointerEvents="none" style={[styles.shade, { left: box.left + box.width, top: box.top, width: (1 - crop.right) * fit.width, height: box.height }]} />
        <View pointerEvents="none" style={[styles.frame, box]} />
        <View {...handles.start} style={[styles.handleTouch, { left: box.left - 22, top: box.top - 22 }]}><View style={styles.handleDot} /></View>
        <View {...handles.end} style={[styles.handleTouch, { left: box.left + box.width - 22, top: box.top + box.height - 22 }]}><View style={styles.handleDot} /></View>
      </> : null}
    </View>
    <View style={styles.actions}>
      <View style={styles.tools}>
        <Pressable accessibilityRole="button" accessibilityLabel="Повернуть фото на 90 градусов вправо" onPress={rotate} style={styles.reset}>
          <RotateCw size={18} color={SCANNER_CAMERA_COLORS.secondary} /><Text style={styles.resetText}>Повернуть</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => setCrop(FULL_NUTRITION_CROP)} style={styles.reset}><Text style={styles.resetText}>Весь кадр</Text></Pressable>
      </View>
      <AppButton label="Распознать КБЖУ" onPress={() => onUse(crop, rotation)} />
      <Pressable accessibilityRole="button" onPress={onBack} style={styles.reset}><Text style={styles.resetText}>Выбрать другое фото</Text></Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: SCANNER_CAMERA_COLORS.background },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12 },
  back: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, color: SCANNER_CAMERA_COLORS.text, textAlign: "center", fontFamily: fonts.bold, fontSize: 20 },
  hint: { paddingHorizontal: 24, paddingVertical: 12, color: SCANNER_CAMERA_COLORS.secondary, textAlign: "center", fontFamily: fonts.medium, fontSize: 14, lineHeight: 21 },
  imageArea: { flex: 1, margin: 24, overflow: "visible" },
  shade: { position: "absolute", backgroundColor: "#00000099" },
  frame: { position: "absolute", borderWidth: 2, borderColor: SCANNER_CAMERA_COLORS.text },
  handleTouch: { position: "absolute", width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  handleDot: { width: 18, height: 18, borderRadius: 9, backgroundColor: SCANNER_CAMERA_COLORS.text, borderWidth: 2, borderColor: SCANNER_CAMERA_COLORS.background },
  actions: { paddingHorizontal: 24, paddingTop: 12, gap: 4 },
  tools: { flexDirection: "row", justifyContent: "center", gap: 24 },
  reset: { minHeight: 44, flexDirection: "row", gap: 8, justifyContent: "center", alignItems: "center" },
  resetText: { color: SCANNER_CAMERA_COLORS.secondary, fontFamily: fonts.medium, fontSize: 14 },
});
