/** D01-2: runtime catalog; the 63-step dev history is archived under scripts/d01/history. */
import { trainingPlansBaseline } from "./TrainingPlansBaseline.generated.ts";
import { plansIntegrityMigration } from "./PlansIntegrityMigration.ts";
import { navigationGroupsMigration } from "./NavigationGroupsMigration.ts";
import { workbookDraftMigration } from "./WorkbookDraftMigration.ts";
import { cycleRestMigration } from "./CycleRestMigration.ts";
export const devTrainingPlansCatalog = [...trainingPlansBaseline, plansIntegrityMigration, navigationGroupsMigration, workbookDraftMigration, cycleRestMigration, {
  version: 6, checksum: "plans-v6-history-mode",
  statements: ["ALTER TABLE training_programs ADD COLUMN history_mode TEXT CHECK (history_mode IN ('LATEST', 'WEEK_TYPE', 'REP_RANGE'))"],
}];
export const DEV_TRAINING_PLANS_LEDGER = "training_plans_schema_migrations";
