-- Additive and nullable: existing tasks keep NULL, which changes nothing for them.
-- Roll back with: ALTER TABLE "tasks" DROP COLUMN "planned_since";
ALTER TABLE "tasks" ADD COLUMN "planned_since" TIMESTAMP(3);
