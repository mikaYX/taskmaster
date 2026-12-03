-- CreateTable
CREATE TABLE "task_escalations" (
    "task_id" INTEGER NOT NULL,
    "delay_hours" INTEGER NOT NULL,
    "enabled_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "email_user_ids" JSONB,
    "email_group_ids" JSONB,
    "email_custom" JSONB,
    "channel_ids" JSONB,

    CONSTRAINT "task_escalations_pkey" PRIMARY KEY ("task_id")
);

-- AddForeignKey
ALTER TABLE "task_escalations" ADD CONSTRAINT "task_escalations_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
