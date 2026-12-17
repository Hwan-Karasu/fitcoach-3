export { AddFoodScreen, type CatalogFilter } from "./presentation/AddFoodScreen.tsx";
export { FoodEditorScreen } from "./presentation/FoodEditorScreen.tsx";
export { NutritionHomeScreen } from "./presentation/NutritionHomeScreen.tsx";
export { NutritionHomeCards } from "./presentation/NutritionHomeCards.tsx";
export { ClientDayProvider, useClientDay } from "./presentation/ClientDay.tsx";
export { DayTabs } from "./presentation/DayTabs.tsx";
export { DaySwipe } from "./presentation/DaySwipe.tsx";
export { NutritionStatsScreen } from "./presentation/NutritionStatsScreen.tsx";
export { MetricScreen, metricTitle } from "./presentation/MetricScreen.tsx";
export type { MetricId } from "./domain/MetricSeries.ts";
export type { CalcClientBody, SaveCalcProfile } from "./presentation/NutritionCalcScreen.tsx";
export { RecipeEditorScreen } from "./presentation/RecipeEditorScreen.tsx";
export type { FoodBasis, FoodBasisUnit, FoodInput, FoodProduct, Nutrients } from "./domain/FoodModel.ts";
export type { FoodCatalogCommittedChange, FoodCatalogPort } from "./domain/FoodCatalogPort.ts";
export { formatDecimalX10, parseDecimalX10, scaleNutrients, validateFood } from "./domain/FoodRules.ts";
export type { Recipe, RecipeIngredient, RecipeInput } from "./domain/RecipeModel.ts";
export type { RecipeCatalogCommittedChange, RecipeCatalogPort } from "./domain/RecipeCatalogPort.ts";
export type { FoodSnapshot } from "./domain/FoodSnapshot.ts";
export { recipeBases, recipeTotals, validateRecipe, type RecipeBasis } from "./domain/RecipeRules.ts";
export { snapshotOfFood, snapshotOfRecipe } from "./domain/FoodSnapshot.ts";
export { MEAL_SLOTS, type DayState, type DaySummary, type DiaryEntry, type DiaryEntryInput, type MealSlot, type WaterDay } from "./domain/DiaryModel.ts";
export type { DiaryCommittedChange, NutritionDiaryPort } from "./domain/NutritionDiaryPort.ts";
export type { SavedMeal, SavedMealInput } from "./domain/SavedMeal.ts";
export { accountedDates, isLocalDate, summarizeDay, sumNutrients } from "./domain/DiaryRules.ts";
export { TARGET_METRICS, type Corridors, type RangeVerdict, type ResolvedTarget, type TargetException, type TargetMetric, type TargetRange, type TargetVersion,
  type TargetVersionInput, type WeekdayIndex } from "./domain/TargetModel.ts";
export type { NutritionTargetsPort, TargetsCommittedChange } from "./domain/NutritionTargetsPort.ts";
export { affectedPeriod, assessDay, energyConsistency, judge, resolveTarget, validateCorridors, validateVersion, versionFor, weekdayOf } from "./domain/TargetRules.ts";
export type { CalcCommittedChange, CalcProfileParticipant, NutritionCalcPort, StepsDay, StoredCalcProfile, WorkoutMark } from "./domain/NutritionCalcPort.ts";
export { CALC_ACTIVITIES, CALC_GOALS, CALC_INTENSITIES, calcMacros, deriveCalc, type CalcActivity, type CalcGoal, type CalcInputs, type CalcIntensity,
  type CalcProfile, type CalcResult, type CalcSex } from "./domain/CalcRules.ts";
export { computeNutritionStats, type MetricStats, type NutritionDayPoint, type NutritionStats, type NutritionStatsInput } from "./domain/NutritionStats.ts";

export { formatNutrientX100, parseNutrientX100 } from "./domain/NutrientPrecision.ts";

export type { NutritionOcrPort, OcrDocument, OcrToken, NutritionLabelDraft } from "./domain/NutritionLabel.ts";
