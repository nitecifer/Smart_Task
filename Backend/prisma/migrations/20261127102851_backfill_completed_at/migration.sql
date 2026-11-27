-- Tasks completed before completedAt existed: use their last update time as the best estimate.
UPDATE "Task" SET "completedAt" = "updatedAt" WHERE "status" = 'COMPLETED' AND "completedAt" IS NULL;
