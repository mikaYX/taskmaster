-- Todo trash (soft delete for 30 days), edited comments and checklist templates.
-- AlterTable
ALTER TABLE "todo_comments" ADD COLUMN     "edited_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "todos" ADD COLUMN     "deleted_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "todo_templates" (
    "id" SERIAL NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "priority" "TodoPriority" NOT NULL DEFAULT 'NORMAL',
    "scope" "TodoScope" NOT NULL DEFAULT 'PRIVATE',
    "subtasks" TEXT[],
    "user_id" INTEGER NOT NULL,
    "site_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "todo_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "todo_templates_user_id_idx" ON "todo_templates"("user_id");

-- CreateIndex
CREATE INDEX "todo_templates_site_id_idx" ON "todo_templates"("site_id");

-- CreateIndex
CREATE INDEX "todos_deleted_at_idx" ON "todos"("deleted_at");

-- AddForeignKey
ALTER TABLE "todo_templates" ADD CONSTRAINT "todo_templates_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "todo_templates" ADD CONSTRAINT "todo_templates_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

