/** D01-2: runtime catalog; the 63-step dev history is archived under scripts/d01/history. */
import { trainingExecutionBaseline } from "./TrainingExecutionBaseline.generated.ts";
import { executionIntegrityMigration } from "./ExecutionIntegrityMigration.ts";
import { unknownWorkoutDateMigration } from "./UnknownWorkoutDateMigration.ts";
import { calendarAppointmentLinkMigration } from "./CalendarAppointmentLinkMigration.ts";
import { sideRpeMigration } from "./SideRpeMigration.ts";
import { sideDropsMigration } from "./SideDropsMigration.ts";
export const devTrainingExecutionCatalog = [...trainingExecutionBaseline, executionIntegrityMigration, unknownWorkoutDateMigration, calendarAppointmentLinkMigration, sideRpeMigration, sideDropsMigration, {
  version: 7, checksum: "execution-v7-set-history-context",
  statements: ["ALTER TABLE training_performed_sets ADD COLUMN history_context TEXT CHECK (history_context IS NULL OR json_valid(history_context))"],
}];
export const DEV_TRAINING_EXECUTION_LEDGER = "training_execution_schema_migrations";
