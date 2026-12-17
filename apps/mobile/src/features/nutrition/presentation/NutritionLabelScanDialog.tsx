import { useEffect, useRef, useState } from "react";
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { ArrowLeft } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppButton, ConfirmDialog, InlineNotice, LoadingState } from "../../../shared/ui/components/public.ts";
import { usePrototypeTheme } from "../../../shared/ui/theme/PrototypeThemeProvider.tsx";
import { fonts } from "../../../shared/ui/theme/typography.ts";
import { scanNutritionLabel } from "../application/ScanNutritionLabel.ts";
import { NUTRIENT_KEYS, type NutrientKey } from "../domain/FoodModel.ts";
import type { NutritionLabelDraft, NutritionOcrPort, OcrDocument } from "../domain/NutritionLabel.ts";
import { formatNutrientX100 } from "../domain/NutrientPrecision.ts";
import type { FoodBasis } from "../domain/FoodModel.ts";
import { basisText } from "./nutritionFormat.ts";
import { parseNutritionLabel } from "../domain/ParseNutritionLabel.ts";
import type { NutritionCrop, NutritionPhoto, NutritionPhotoPort, NutritionPhotoRotation, NutritionPhotoSession } from "../domain/NutritionPhoto.ts";
import { NutritionLabelCameraScreen } from "./NutritionLabelCameraScreen.tsx";
import { NutritionPhotoCropScreen } from "./NutritionPhotoCropScreen.tsx";

const titles: Readonly<Record<NutrientKey, string>> = { kcalX100: "Калории, ккал", proteinX100: "Белки, г", fatX100: "Жиры, г", carbsX100: "Углеводы, г" };
const manualBases: readonly Readonly<{ label: string; basis: FoodBasis }>[] = [
  { label: "На 100 г", basis: { unit: "G", amountX10: 1000 } },
  { label: "На 100 мл", basis: { unit: "ML", amountX10: 1000 } },
  { label: "На 1 порцию", basis: { unit: "PORTION", amountX10: 10 } },
];

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("OCR_UNAVAILABLE")) return "Сканер недоступен в этой версии приложения. Заполните продукт вручную.";
  if (message.includes("OCR_BUSY")) return "Предыдущая обработка ещё завершается. Повторите попытку через несколько секунд.";
  if (message.includes("OCR_TIMEOUT")) return "Распознавание заняло слишком много времени. Обрежьте кадр до таблицы или сделайте новое фото.";
  if (message.includes("OCR_MEMORY_LIMIT") || message.includes("OCR_IMAGE_TOO_COMPLEX")) return "Изображение слишком большое или сложное. Сфотографируйте только таблицу пищевой ценности.";
  return "Не удалось распознать этикетку. Попробуйте другое фото или заполните продукт вручную.";
}

/** Review is read-only; the existing editor remains the only product form. */
export function NutritionLabelScanDialog({ ocr, photos, initiallyOpen = false, disabled, previousText, hasValues, onApply }: Readonly<{
  ocr: NutritionOcrPort; photos: NutritionPhotoPort; initiallyOpen?: boolean; disabled: boolean; previousText: string; hasValues: boolean;
  onApply: (draft: NutritionLabelDraft) => string | null;
}>) {
  const { palette } = usePrototypeTheme();
  const colors = palette.tokens;
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(initiallyOpen);
  const [stage, setStage] = useState<"CAMERA" | "CROP" | "REVIEW">("CAMERA");
  const [photo, setPhoto] = useState<NutritionPhoto | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [processing, setProcessing] = useState(false);
  const [document, setDocument] = useState<OcrDocument | null>(null);
  const [draft, setDraft] = useState<NutritionLabelDraft | null>(null);
  const [preview, setPreview] = useState<Readonly<{ uri: string; ratio: number }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const session = useRef<AbortController | null>(null);
  const media = useRef<NutritionPhotoSession | null>(null);
  const currentEpoch = useRef(0);
  const visibleRef = useRef(initiallyOpen);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; session.current?.abort(); session.current = null; media.current?.dispose(); media.current = null; };
  }, []);

  const close = () => {
    session.current?.abort(); session.current = null;
    visibleRef.current = false; currentEpoch.current++;
    media.current?.dispose(); media.current = null;
    setVisible(false); setProcessing(false); setPhoto(null); setDocument(null); setDraft(null); setPreview(null); setError(null); setConfirm(false);
  };
  const camera = () => {
    session.current?.abort(); session.current = null;
    media.current?.dispose(); media.current = null;
    currentEpoch.current++; setEpoch(currentEpoch.current); visibleRef.current = true;
    setVisible(true); setStage("CAMERA"); setPhoto(null); setDocument(null); setDraft(null); setPreview(null); setError(null); setConfirm(false); setProcessing(false);
  };
  const receivePhoto = (image: NutritionPhoto, cameraOwned: boolean) => {
    if (!alive.current || !visibleRef.current || currentEpoch.current !== epoch) {
      if (cameraOwned) { const stale = photos.createSession(); stale.adoptCameraPhoto(image); stale.dispose(); }
      return;
    }
    media.current ??= photos.createSession();
    if (cameraOwned) media.current.adoptCameraPhoto(image);
    setPhoto(image); setStage("CROP");
  };
  const recognize = async (crop: NutritionCrop, rotation: NutritionPhotoRotation) => {
    if (session.current !== null || photo === null || media.current === null) return;
    const controller = new AbortController();
    session.current = controller;
    setStage("REVIEW"); setProcessing(true); setError(null); setDocument(null); setDraft(null);
    try {
      const image = await media.current.crop(photo, crop, rotation);
      if (controller.signal.aborted || session.current !== controller) return;
      setPreview({ uri: image.uri, ratio: image.width > 0 && image.height > 0 ? image.width / image.height : 2 });
      const recognized = await scanNutritionLabel(ocr, image.uri, controller.signal);
      if (controller.signal.aborted || session.current !== controller) return;
      setDocument(recognized.document); setDraft(recognized.draft);
    } catch (failure) {
      if (!controller.signal.aborted && session.current === controller) setError(errorText(failure));
    } finally {
      if (session.current === controller) { session.current = null; setProcessing(false); }
    }
  };
  const apply = () => {
    if (draft === null || processing || draft.basis === null) return;
    const problem = onApply(draft);
    if (problem !== null) { setConfirm(false); setError(problem); return; }
    close();
  };
  const applicable = draft?.basis !== null && draft !== null && NUTRIENT_KEYS.some((key) => draft.nutrients[key] !== null);
  const nextText = draft === null ? "" : `${draft.basis === null ? "Основа не определена" : basisText(draft.basis)}\n`
    + NUTRIENT_KEYS.map((key) => `${titles[key]}: ${draft.nutrients[key] === null ? "не распознано" : formatNutrientX100(draft.nutrients[key]!)}`).join("\n");
  return <>
    <AppButton variant="secondary" label="Сканировать КБЖУ" disabled={disabled} onPress={camera} />
    <Modal visible={visible} presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent animationType="slide" onRequestClose={stage === "CROP" ? camera : close}>
      {visible ? <>
        {stage === "CAMERA" ? <NutritionLabelCameraScreen key={epoch} onClose={close} onPhoto={receivePhoto} /> : null}
        {stage === "CROP" && photo !== null ? <NutritionPhotoCropScreen key={photo.uri} photo={photo} onBack={camera} onUse={(crop, rotation) => { void recognize(crop, rotation); }} /> : null}
        {stage === "REVIEW" ? <View accessibilityViewIsModal style={[styles.review, { backgroundColor: colors.canvas, paddingTop: insets.top, paddingBottom: Math.max(16, insets.bottom) }]}>
          <View style={styles.header}>
            <Pressable accessibilityRole="button" accessibilityLabel="Закрыть сканер" style={styles.back} onPress={close}><ArrowLeft size={28} color={colors.textPrimary} /></Pressable>
            <Text accessibilityRole="header" style={[styles.headerTitle, { color: colors.textPrimary }]}>Проверьте КБЖУ</Text><View style={styles.back} />
          </View>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Text style={[styles.text, { color: colors.textSecondary }]}>Сверьте значения и основу с этикеткой. После применения каждое поле можно исправить в редакторе.</Text>
            {error !== null ? <InlineNotice kind="error">{error}</InlineNotice> : null}
            {processing ? <LoadingState label="Подготавливаем фото и распознаём этикетку…" /> : null}
            {preview !== null && !processing ? <Image source={{ uri: preview.uri }} style={[styles.preview, { height: Math.max(48, Math.min(180, (width - 64) / preview.ratio)) }]} resizeMode="contain" accessibilityLabel="Фотография пищевой этикетки для проверки" /> : null}
            {draft !== null && !processing ? <>
              {draft.basisCandidates.length === 0 ? <>
                <Text style={[styles.text, { color: colors.textSecondary }]}>Если заголовок не прочитан, выберите основу по этикетке:</Text>
                <View style={styles.bases}>
                  {manualBases.map(({ label, basis }) => <AppButton key={basis.unit} compact
                    variant={draft.basis?.unit === basis.unit ? "primary" : "secondary"} label={label}
                    accessibilityLabel={`${label}${draft.basis?.unit === basis.unit ? ", выбрано" : ""}`}
                    onPress={() => { if (document !== null) setDraft(parseNutritionLabel(document, basis)); }} />)}
                </View>
              </> : null}
              {draft.basisCandidates.map((candidate) => <AppButton key={candidate.id} compact variant={candidate.id === draft.selectedBasisId ? "primary" : "secondary"}
                label={candidate.label} accessibilityLabel={`${candidate.label}${candidate.id === draft.selectedBasisId ? ", выбрано" : ""}`} onPress={() => { if (document !== null) setDraft(parseNutritionLabel(document, candidate.id)); }} />)}
              {NUTRIENT_KEYS.map((key) => <View key={key}>
                <Text style={[styles.text, { color: colors.textPrimary }]}>{titles[key]}: {draft.nutrients[key] === null ? "не распознано" : formatNutrientX100(draft.nutrients[key]!)}</Text>
                {draft.evidence[key] !== undefined ? <Text style={[styles.hint, { color: colors.textSecondary }]}>{draft.evidence[key]}</Text> : null}
              </View>)}
              {draft.warnings.map((warning) => <InlineNotice key={warning} kind="warning">{warning}</InlineNotice>)}
              <AppButton label={hasValues ? "Заменить КБЖУ и основу" : "Заполнить поля"} disabled={!applicable}
                onPress={() => { if (hasValues) setConfirm(true); else apply(); }} />
            </> : null}
            {!processing ? <AppButton label="Переснять или выбрать другое фото" variant="secondary" onPress={camera} /> : null}
            <AppButton label={processing ? "Отменить обработку" : "Вернуться к ручному вводу"} variant="ghost" onPress={close} />
          </ScrollView>
        </View> : null}
        <ConfirmDialog visible={confirm} title="Заменить значения продукта?" confirmLabel="Заменить" onCancel={() => setConfirm(false)} onConfirm={apply}
          description={`Сейчас:\n${previousText}\n\nПосле сканирования:\n${nextText}\n\nНе распознанные поля станут пустыми. При изменении количества дополнительные нутриенты пересчитаются на новую основу. Продукт сохранится только после нажатия кнопки сохранения в редакторе.`} />
      </> : null}
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  review: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12 },
  back: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  headerTitle: { flex: 1, textAlign: "center", fontFamily: fonts.bold, fontSize: 20 },
  content: { padding: 20, gap: 14 },
  text: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20 },
  hint: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 18 },
  preview: { width: "100%" },
  bases: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
