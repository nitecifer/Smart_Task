ALTER TABLE "User" ADD COLUMN "lastLoginAt" TIMESTAMP(3);
CREATE TABLE "CustomRole" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '', "baseRole" "Role" NOT NULL,
  "permissions" TEXT[] NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CustomRole_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CustomRole_baseRole_check" CHECK ("baseRole" <> 'ADMIN'),
  CONSTRAINT "CustomRole_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CustomRole_id_orgId_key" ON "CustomRole"("id", "orgId");
CREATE UNIQUE INDEX "CustomRole_orgId_name_key" ON "CustomRole"("orgId", "name");
ALTER TABLE "OrgMembership" ADD COLUMN "customRoleId" TEXT;
CREATE INDEX "OrgMembership_customRoleId_idx" ON "OrgMembership"("customRoleId");
ALTER TABLE "OrgMembership" ADD CONSTRAINT "OrgMembership_customRoleId_orgId_fkey" FOREIGN KEY ("customRoleId", "orgId") REFERENCES "CustomRole"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TABLE "Team" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "name" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Team_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Team_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Team_id_orgId_key" ON "Team"("id", "orgId");
CREATE UNIQUE INDEX "Team_orgId_name_key" ON "Team"("orgId", "name");
CREATE TABLE "TeamMembership" (
  "teamId" TEXT NOT NULL, "orgId" TEXT NOT NULL, "userId" TEXT NOT NULL, "isLead" BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT "TeamMembership_pkey" PRIMARY KEY ("teamId", "userId"),
  CONSTRAINT "TeamMembership_teamId_orgId_fkey" FOREIGN KEY ("teamId", "orgId") REFERENCES "Team"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TeamMembership_orgId_userId_fkey" FOREIGN KEY ("orgId", "userId") REFERENCES "OrgMembership"("orgId", "userId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "TeamMembership_orgId_userId_idx" ON "TeamMembership"("orgId", "userId");
CREATE TABLE "AuditLog" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "actorId" TEXT, "event" TEXT NOT NULL, "target" TEXT, "details" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AuditLog_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "AuditLog_orgId_createdAt_idx" ON "AuditLog"("orgId", "createdAt");
CREATE INDEX "AuditLog_orgId_event_createdAt_idx" ON "AuditLog"("orgId", "event", "createdAt");
