import { arrayOf, id, integer, nullableInteger, nullableText, object, text } from "../../../shared/domain/JsonShape.ts";
import type { FoodSnapshot } from "./FoodSnapshot.ts";
import type { Nutrients } from "./FoodModel.ts";
const unit = (value: unknown): boolean => ["G", "ML", "PIECE", "PORTION"].includes(String(value));
const nutrients = (value: unknown): value is Nutrients => object(value)
  && [value.kcalX100, value.proteinX100, value.fatX100, value.carbsX100].every(nullableInteger);
const ingredient = (value: unknown): value is FoodSnapshot["ingredients"][number] => object(value)
  && id(value.foodId) && text(value.name) && unit(value.unit) && integer(value.quantityX10) && value.quantityX10 > 0;
export const storedIngredients = (value: unknown): value is FoodSnapshot["ingredients"] => arrayOf(value, ingredient);
export const storedFoodSnapshot = (value: unknown): value is FoodSnapshot => object(value) && object(value.source) && id(value.source.id)
  && ["FOOD", "RECIPE"].includes(String(value.source.kind)) && text(value.name) && nullableText(value.brand)
  && object(value.basis) && unit(value.basis.unit) && integer(value.basis.amountX10) && value.basis.amountX10 > 0
  && (value.rounding === undefined || value.rounding === "TENTHS" || value.rounding === "HUNDREDTHS")
  && nutrients(value.perBasis) && nutrients(value.eaten) && integer(value.quantityX10) && value.quantityX10 > 0
  && storedIngredients(value.ingredients);
export const storedFoodSnapshots = (value: unknown): value is FoodSnapshot[] => arrayOf(value, storedFoodSnapshot);
