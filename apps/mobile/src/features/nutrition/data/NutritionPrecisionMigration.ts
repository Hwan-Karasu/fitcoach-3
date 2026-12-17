import type { MigrationStep } from "../../../shared/db/MigrationRunner.ts";
import type { SqliteStatementPort } from "../../../shared/db/SqlitePort.ts";
import { guardRows, jsonArray, jsonText, validJson } from "../../../shared/db/SchemaGuards.ts";
import { ingredientsSql } from "./SnapshotJsonSql.ts";

/** Frozen v3 conversion. Never reinterpret an X10 JSON value as X100 by its magnitude. */
const renamed: Readonly<Record<string, string>> = {
  kcalX10: "kcalX100", proteinX10: "proteinX100", fatX10: "fatX100", carbsX10: "carbsX100",
  minX10: "minX100", maxX10: "maxX100", valueX10: "valueX100",
};
export function upgradeNutritionJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(upgradeNutritionJson);
  if (value === null || typeof value !== "object") return value;
  const input = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(input)) {
    if (renamed[key] !== undefined) {
      if (item !== null && (typeof item !== "number" || !Number.isSafeInteger(item) || item < 0 || item > 100_000_000)) {
        throw new Error("NUTRITION_PRECISION_INVALID");
      }
      output[renamed[key]] = item === null ? null : (item as number) * 10;
    } else output[key] = upgradeNutritionJson(item);
  }
  if ("perBasis" in input && "eaten" in input && "basis" in input) output.rounding = "TENTHS";
  return output;
}

const keys = ["kcal", "protein", "fat", "carbs"] as const;
const columns: Readonly<Record<string, readonly string[]>> = {
  food_products: keys.map((key) => `${key}_x10`),
  food_diary_entries: keys.flatMap((key) => [`per_${key}_x10`, `override_${key}_x10`]),
  nutrition_target_days: keys.flatMap((key) => [`${key}_min_x10`, `${key}_max_x10`]),
  nutrition_target_exceptions: keys.flatMap((key) => [`${key}_min_x10`, `${key}_max_x10`]),
};
const jsonColumns: Readonly<Record<string, readonly string[]>> = {
  food_products: ["extra_nutrients_json"], nutrition_target_versions: ["home_adjustment_json"],
  nutrition_saved_meals: ["snapshots_json"], nutrition_batch_commands: ["payload_json", "result_json"],
};

const nutrientJson = (json: string, path: string) => keys.map((key) =>
  `json_type(${json}, '${path}.${key}X100') IN ('integer','null')`).join(" AND ");
const snapshot = (json: string): string => `(${jsonText(json, "$.name")} AND json_type(${json}, '$.brand') IN ('text','null')
  AND ${jsonText(json, "$.source.id")} AND json_extract(${json}, '$.source.kind') IN ('FOOD','RECIPE')
  AND json_extract(${json}, '$.basis.unit') IN ('G','ML','PIECE','PORTION')
  AND json_type(${json}, '$.basis.amountX10') = 'integer' AND json_extract(${json}, '$.basis.amountX10') > 0
  AND json_type(${json}, '$.quantityX10') = 'integer' AND json_extract(${json}, '$.quantityX10') > 0
  AND (json_type(${json}, '$.rounding') IS NULL OR json_extract(${json}, '$.rounding') IN ('TENTHS','HUNDREDTHS'))
  AND ${nutrientJson(json, "$.perBasis")} AND ${nutrientJson(json, "$.eaten")} AND ${ingredientsSql(json, "$.ingredients")})`;
const checks = [
  { name: "nutrition_batch_payload_json", table: "nutrition_batch_commands", valid: (row: string) => validJson(`${row}.payload_json`,
    jsonArray(`${row}.payload_json`, "$", "payload", (item) => `${jsonText(item, "$.localDate")} AND ${jsonText(item, "$.slot")}
      AND ${snapshot(`json_quote(json_extract(${item}, '$.snapshot'))`)}`)) },
  { name: "nutrition_saved_meal_json", table: "nutrition_saved_meals", valid: (row: string) => validJson(`${row}.snapshots_json`,
    jsonArray(`${row}.snapshots_json`, "$", "snapshot", snapshot)) },
];

async function migrateData(tx: SqliteStatementPort): Promise<void> {
  for (const [table, names] of Object.entries(columns)) {
    const fields = names.map((name) => name.replace(/_x10$/u, "_x100"));
    const invalid = fields.map((name) => `(typeof(${name}) NOT IN ('integer','null') OR ${name} < 0 OR ${name} > 100000000)`).join(" OR ");
    if (await tx.first(`SELECT 1 FROM ${table} WHERE ${invalid} LIMIT 1`) !== null) throw new Error("NUTRITION_PRECISION_INVALID");
    await tx.run(`UPDATE ${table} SET ${fields.map((name) => `${name} = ${name} * 10`).join(", ")}`);
  }
  await tx.run(`UPDATE food_products SET kcal_mode = CASE WHEN kcal_x100 IS NULL OR
    (protein_x100 IS NOT NULL AND fat_x100 IS NOT NULL AND carbs_x100 IS NOT NULL
      AND kcal_x100 = 4 * protein_x100 + 9 * fat_x100 + 4 * carbs_x100) THEN 'AUTO' ELSE 'EXPLICIT' END`);
  for (const [table, names] of Object.entries(jsonColumns)) {
    for (const name of names) {
      const rows = await tx.all<{ rowId: number; data: string }>(`SELECT rowid AS rowId, ${name} AS data FROM ${table} WHERE ${name} IS NOT NULL`);
      for (const row of rows) await tx.run(`UPDATE ${table} SET ${name} = ? WHERE rowid = ?`,
        [JSON.stringify(upgradeNutritionJson(JSON.parse(row.data))), row.rowId]);
    }
  }
}

export const nutritionPrecisionMigration: MigrationStep = {
  version: 3, checksum: "nutrition-hundredths-v3-20261123",
  statements: [
    ...checks.flatMap(({ name }) => ["insert", "update"].map((operation) => `DROP TRIGGER ${name}_${operation}`)),
    ...Object.entries(columns).flatMap(([table, names]) => names.map((name) =>
      `ALTER TABLE ${table} RENAME COLUMN ${name} TO ${name.replace(/_x10$/u, "_x100")}`)),
    "ALTER TABLE food_products ADD COLUMN kcal_mode TEXT NOT NULL DEFAULT 'AUTO' CHECK (kcal_mode IN ('AUTO','EXPLICIT'))",
    "ALTER TABLE food_diary_entries ADD COLUMN portion_rounding TEXT NOT NULL DEFAULT 'TENTHS' CHECK (portion_rounding IN ('TENTHS','HUNDREDTHS'))",
    ...checks.flatMap((check) => guardRows(check.name, check.table, check.valid, "NUTRITION_JSON_INVALID")),
  ], migrateData,
};
