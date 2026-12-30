-- Audit fixes (2026-12-29). Written to be re-runnable (IF NOT EXISTS) so it also
-- applies cleanly to databases that were brought up to date with `prisma db push`.

-- Workspace scoping for insight clusters (multi-tenancy hardening)
ALTER TABLE "ContentCluster" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
CREATE INDEX IF NOT EXISTS "ContentCluster_workspaceId_idx" ON "ContentCluster"("workspaceId");

-- H-6: which model produced each embedding; B-2: reconcile grace-period marker
ALTER TABLE "Comment" ADD COLUMN IF NOT EXISTS "embeddingModel" TEXT;
ALTER TABLE "Comment" ADD COLUMN IF NOT EXISTS "missingSinceAt" TIMESTAMP(3);

-- L-12: per-workspace webhook health
ALTER TABLE "WebhookEventLog" ADD COLUMN IF NOT EXISTS "workspaceIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- M-10: approved links for drafted replies
ALTER TABLE "BrandVoiceConfig" ADD COLUMN IF NOT EXISTS "bookingUrl" TEXT;
ALTER TABLE "BrandVoiceConfig" ADD COLUMN IF NOT EXISTS "supportEmail" TEXT;
ALTER TABLE "BrandVoiceConfig" ADD COLUMN IF NOT EXISTS "docsUrl" TEXT;

-- Vector search: HNSW cosine index (pgvector >= 0.5.0; available on Supabase and pgvector images).
-- Previously created by `npm run db:vector-index`; kept idempotent so both paths coexist.
CREATE INDEX IF NOT EXISTS comment_embedding_hnsw_idx ON "Comment" USING hnsw (embedding vector_cosine_ops);
