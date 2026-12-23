-- Each of these indexes is the beginning of another key of its table, which serves the
-- same searches: no data is touched. To roll back:
--   CREATE INDEX "task_notifications_task_id_idx" ON "task_notifications"("task_id");
--   CREATE INDEX "task_occurrence_overrides_task_id_original_date_idx" ON "task_occurrence_overrides"("task_id", "original_date");
--   CREATE INDEX "todos_site_id_idx" ON "todos"("site_id");
--   CREATE INDEX "user_site_assignments_user_id_idx" ON "user_site_assignments"("user_id");
DROP INDEX "task_notifications_task_id_idx";
DROP INDEX "task_occurrence_overrides_task_id_original_date_idx";
DROP INDEX "todos_site_id_idx";
DROP INDEX "user_site_assignments_user_id_idx";
