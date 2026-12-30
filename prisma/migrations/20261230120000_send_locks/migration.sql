-- One row per in-flight non-repeatable action (posting a reply); see src/lib/send-lock.ts.
CREATE TABLE IF NOT EXISTS "SendLock" (
    "key" TEXT NOT NULL,
    "owner" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SendLock_pkey" PRIMARY KEY ("key")
);
