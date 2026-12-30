-- Shared rate-limit counters (works across serverless instances and replicas).
CREATE TABLE IF NOT EXISTS "RateLimitWindow" (
    "key" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "RateLimitWindow_pkey" PRIMARY KEY ("key","windowStart")
);
CREATE INDEX IF NOT EXISTS "RateLimitWindow_windowStart_idx" ON "RateLimitWindow"("windowStart");
