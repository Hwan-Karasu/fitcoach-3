import type { MigrationStep } from "../../../../shared/db/MigrationRunner.ts";

/** Per-side mini-sets for unilateral drop sets. Existing plain drop rows keep their original table. */
export const sideDropsMigration: MigrationStep = {
  version: 6,
  checksum: "execution-v6-side-drops-20261120",
  statements: [`CREATE TABLE training_performed_side_drops (
    workspace_id TEXT NOT NULL,
    set_id TEXT NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('L','R')),
    position INTEGER NOT NULL CHECK (position BETWEEN 2 AND 10),
    reps INTEGER CHECK (reps IS NULL OR reps BETWEEN 1 AND 999),
    load_grams INTEGER CHECK (load_grams IS NULL OR load_grams BETWEEN 0 AND 1000000),
    duration_sec INTEGER CHECK (duration_sec IS NULL OR duration_sec BETWEEN 1 AND 86400),
    distance_m INTEGER CHECK (distance_m IS NULL OR distance_m BETWEEN 1 AND 1000000),
    PRIMARY KEY (workspace_id, set_id, side, position),
    FOREIGN KEY (workspace_id, set_id, side) REFERENCES training_performed_sides(workspace_id, set_id, side) ON DELETE RESTRICT
  )`, `CREATE TRIGGER training_performed_side_drops_only_drop BEFORE INSERT ON training_performed_side_drops
    WHEN COALESCE((SELECT set_type FROM training_performed_sets WHERE id = NEW.set_id AND workspace_id = NEW.workspace_id), '') <> 'DROP'
    BEGIN SELECT RAISE(ABORT, 'INVALID_METRIC'); END`],
};
