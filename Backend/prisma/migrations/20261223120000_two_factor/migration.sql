ALTER TABLE "User" ADD COLUMN "securityVersion" INTEGER NOT NULL DEFAULT 0,
                   ADD COLUMN "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "UserTwoFactor" (
    "userId" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "setupHash" TEXT,
    "setupExpiresAt" TIMESTAMP(3),
    "setupVersion" INTEGER,
    "lastCounter" INTEGER NOT NULL DEFAULT -1,
    "recoveryHashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "challengeHash" TEXT,
    "challengeExpiresAt" TIMESTAMP(3),
    "challengeVersion" INTEGER,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "failureWindowEnds" TIMESTAMP(3),
    CONSTRAINT "UserTwoFactor_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "UserTwoFactor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "UserTwoFactor_challengeHash_key" ON "UserTwoFactor"("challengeHash");
