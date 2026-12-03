-- Organizations: a person can belong to many, with a role in each.
-- Existing data is kept: every current user joins a "Default workspace"
-- with the role they had, and all existing projects and tasks move into it.

-- 1. New tables
CREATE TABLE "Organization" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OrgMembership" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'MEMBER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OrgMembership_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OrgInvite" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'MEMBER',
    "invitedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OrgInvite_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OrgMembership_userId_idx" ON "OrgMembership"("userId");
CREATE UNIQUE INDEX "OrgMembership_orgId_userId_key" ON "OrgMembership"("orgId", "userId");
CREATE INDEX "OrgInvite_email_idx" ON "OrgInvite"("email");
CREATE UNIQUE INDEX "OrgInvite_orgId_email_key" ON "OrgInvite"("orgId", "email");

ALTER TABLE "OrgMembership" ADD CONSTRAINT "OrgMembership_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrgMembership" ADD CONSTRAINT "OrgMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrgInvite" ADD CONSTRAINT "OrgInvite_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrgInvite" ADD CONSTRAINT "OrgInvite_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. Move existing people into a default organization (only if there are any)
INSERT INTO "Organization" ("id", "name", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 'Default workspace', NOW(), NOW()
WHERE EXISTS (SELECT 1 FROM "User");

INSERT INTO "OrgMembership" ("id", "orgId", "userId", "role", "createdAt")
SELECT gen_random_uuid()::text, o."id", u."id", u."role", u."createdAt"
FROM "User" u CROSS JOIN (SELECT "id" FROM "Organization" LIMIT 1) o;

-- 3. Projects and tasks belong to an organization
ALTER TABLE "Project" ADD COLUMN "orgId" TEXT;
ALTER TABLE "Task" ADD COLUMN "orgId" TEXT;
UPDATE "Project" SET "orgId" = (SELECT "id" FROM "Organization" LIMIT 1);
UPDATE "Task" SET "orgId" = (SELECT "id" FROM "Organization" LIMIT 1);
ALTER TABLE "Project" ALTER COLUMN "orgId" SET NOT NULL;
ALTER TABLE "Task" ALTER COLUMN "orgId" SET NOT NULL;

CREATE INDEX "Project_orgId_idx" ON "Project"("orgId");
CREATE INDEX "Task_orgId_idx" ON "Task"("orgId");
ALTER TABLE "Project" ADD CONSTRAINT "Project_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Task" ADD CONSTRAINT "Task_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 4. Roles now live on memberships, so the old global role goes
ALTER TABLE "User" DROP COLUMN "role";
