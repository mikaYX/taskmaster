-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "skip_closures" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "closures" (
    "id" SERIAL NOT NULL,
    "label" VARCHAR(255) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "site_id" INTEGER,
    "group_id" INTEGER,
    "announced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "closures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "closures_site_id_idx" ON "closures"("site_id");

-- CreateIndex
CREATE INDEX "closures_group_id_idx" ON "closures"("group_id");

-- CreateIndex
CREATE INDEX "closures_end_date_idx" ON "closures"("end_date");

-- AddForeignKey
ALTER TABLE "closures" ADD CONSTRAINT "closures_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "closures" ADD CONSTRAINT "closures_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "closures" ADD CONSTRAINT "closures_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

