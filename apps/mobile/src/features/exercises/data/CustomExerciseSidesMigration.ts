import type { MigrationStep } from "../../../shared/db/MigrationRunner.ts";

/** Свои упражнения используют тот же раздельный учёт Л/П, что и системные; прежние записи остаются обычными. */
export const customExerciseSidesMigration: MigrationStep = {
  version: 2,
  checksum: "exercises-v2-custom-sides-20261119",
  statements: ["ALTER TABLE custom_exercises ADD COLUMN unilateral INTEGER NOT NULL DEFAULT 0 CHECK (unilateral IN (0, 1))"],
};
