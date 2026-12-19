CREATE TABLE "TaskChecklistItem" (
 "id" TEXT NOT NULL, "taskId" TEXT NOT NULL, "title" TEXT NOT NULL, "done" BOOLEAN NOT NULL DEFAULT false, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "TaskChecklistItem_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "TaskChecklistItem_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "TaskChecklistItem_taskId_createdAt_idx" ON "TaskChecklistItem"("taskId", "createdAt");
CREATE TABLE "TaskAttachment" (
 "id" TEXT NOT NULL, "taskId" TEXT NOT NULL, "uploaderId" TEXT NOT NULL, "name" TEXT NOT NULL, "size" INTEGER NOT NULL, "content" BYTEA NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "TaskAttachment_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "TaskAttachment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "TaskAttachment_taskId_createdAt_idx" ON "TaskAttachment"("taskId", "createdAt");
