-- AlterTable
ALTER TABLE "corrective_actions" ADD COLUMN     "history" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "needs_validation" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "submitted_by_id" INTEGER,
ADD COLUMN     "validator_group_id" INTEGER,
ADD COLUMN     "validator_id" INTEGER;

-- CreateTable
CREATE TABLE "task_action_validations" (
    "task_id" INTEGER NOT NULL,
    "validator_id" INTEGER,
    "validator_group_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_action_validations_pkey" PRIMARY KEY ("task_id")
);

-- CreateIndex
CREATE INDEX "corrective_actions_validator_id_state_idx" ON "corrective_actions"("validator_id", "state");

-- CreateIndex
CREATE INDEX "corrective_actions_validator_group_id_state_idx" ON "corrective_actions"("validator_group_id", "state");

-- AddForeignKey
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_validator_id_fkey" FOREIGN KEY ("validator_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_validator_group_id_fkey" FOREIGN KEY ("validator_group_id") REFERENCES "groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_action_validations" ADD CONSTRAINT "task_action_validations_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_action_validations" ADD CONSTRAINT "task_action_validations_validator_id_fkey" FOREIGN KEY ("validator_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_action_validations" ADD CONSTRAINT "task_action_validations_validator_group_id_fkey" FOREIGN KEY ("validator_group_id") REFERENCES "groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Corrective actions can now wait for an approval.
ALTER TABLE "corrective_actions" DROP CONSTRAINT "corrective_actions_state_check";
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_state_check" CHECK ("state" IN ('OPEN', 'PENDING', 'CLOSED'));
-- One validator at most: a person or a team.
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_one_validator_check" CHECK ("validator_id" IS NULL OR "validator_group_id" IS NULL);
ALTER TABLE "task_action_validations" ADD CONSTRAINT "task_action_validations_one_validator_check" CHECK ("validator_id" IS NULL OR "validator_group_id" IS NULL);
