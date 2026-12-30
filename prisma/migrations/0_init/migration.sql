-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "vector";

-- CreateEnum
CREATE TYPE "Platform" AS ENUM ('FACEBOOK', 'INSTAGRAM', 'LINKEDIN', 'TIKTOK');

-- CreateEnum
CREATE TYPE "TriageStatus" AS ENUM ('UNREAD', 'NEEDS_REPLY', 'DRAFT_READY', 'ANSWERED', 'IGNORED', 'ESCALATED');

-- CreateEnum
CREATE TYPE "PriorityLevel" AS ENUM ('P1_CRITICAL', 'P2_HIGH', 'P3_STANDARD', 'P4_LOW');

-- CreateEnum
CREATE TYPE "CommentCategory" AS ENUM ('LEAD_ENQUIRY', 'PRODUCT_QUESTION', 'COMPLAINT_SUPPORT', 'PRAISE', 'GENERAL_CHAT', 'SPAM_TROLL');

-- CreateEnum
CREATE TYPE "Sentiment" AS ENUM ('POSITIVE', 'NEUTRAL', 'NEGATIVE');

-- CreateEnum
CREATE TYPE "WorkspaceRole" AS ENUM ('ADMIN', 'MANAGER', 'VIEWER');

-- CreateTable
CREATE TABLE "Workspace" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Workspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Membership" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "WorkspaceRole" NOT NULL DEFAULT 'MANAGER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformAccount" (
    "id" TEXT NOT NULL,
    "platform" "Platform" NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "handle" TEXT,
    "avatarUrl" TEXT,
    "accessToken" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSyncedAt" TIMESTAMP(3),
    "workspaceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Post" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "externalPostId" TEXT NOT NULL,
    "effectiveStoryId" TEXT,
    "caption" TEXT,
    "permalink" TEXT,
    "mediaType" TEXT,
    "mediaUrl" TEXT,
    "isPaidAd" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Post_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Comment" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "parentCommentId" TEXT,
    "externalCommentId" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "authorUsername" TEXT,
    "authorExternalId" TEXT,
    "body" TEXT NOT NULL,
    "isFromBrand" BOOLEAN NOT NULL DEFAULT false,
    "isHidden" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "embedding" vector(1536),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Comment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommentTriage" (
    "commentId" TEXT NOT NULL,
    "status" "TriageStatus" NOT NULL DEFAULT 'UNREAD',
    "priority" "PriorityLevel" NOT NULL DEFAULT 'P3_STANDARD',
    "category" "CommentCategory" NOT NULL DEFAULT 'GENERAL_CHAT',
    "aiPriority" "PriorityLevel",
    "aiCategory" "CommentCategory",
    "sentiment" "Sentiment" NOT NULL DEFAULT 'NEUTRAL',
    "requiresHumanReply" BOOLEAN NOT NULL DEFAULT true,
    "aiReasoning" TEXT,
    "topicTags" TEXT[],
    "aiDraftReply" TEXT,
    "assignedTo" TEXT,
    "respondedAt" TIMESTAMP(3),
    "respondedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommentTriage_pkey" PRIMARY KEY ("commentId")
);

-- CreateTable
CREATE TABLE "ContentCluster" (
    "id" TEXT NOT NULL,
    "themeTitle" TEXT NOT NULL,
    "summaryInsight" TEXT NOT NULL,
    "suggestedContentAngle" TEXT NOT NULL,
    "recommendedFormats" TEXT[],
    "commentCount" INTEGER NOT NULL,
    "sampleCommentIds" TEXT[],
    "dateRangeStart" TIMESTAMP(3) NOT NULL,
    "dateRangeEnd" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentCluster_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TriageOverride" (
    "id" TEXT NOT NULL,
    "commentId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "fromValue" TEXT NOT NULL,
    "toValue" TEXT NOT NULL,
    "actorEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TriageOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookEventLog" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "eventCount" INTEGER NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "WebhookEventLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "actorEmail" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LlmUsageDay" (
    "day" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "estTokens" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LlmUsageDay_pkey" PRIMARY KEY ("day")
);

-- CreateTable
CREATE TABLE "BrandVoiceConfig" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "workspaceId" TEXT,
    "brandName" TEXT NOT NULL DEFAULT 'Acme AI',
    "toneGuidelines" TEXT NOT NULL,
    "prohibitedPhrases" TEXT[],
    "signOffStyle" TEXT,
    "escalationRules" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrandVoiceConfig_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Workspace_slug_key" ON "Workspace"("slug");

-- CreateIndex
CREATE INDEX "Membership_email_idx" ON "Membership"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Membership_workspaceId_email_key" ON "Membership"("workspaceId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformAccount_externalAccountId_key" ON "PlatformAccount"("externalAccountId");

-- CreateIndex
CREATE INDEX "PlatformAccount_platform_externalAccountId_idx" ON "PlatformAccount"("platform", "externalAccountId");

-- CreateIndex
CREATE INDEX "PlatformAccount_workspaceId_idx" ON "PlatformAccount"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "Post_externalPostId_key" ON "Post"("externalPostId");

-- CreateIndex
CREATE INDEX "Post_accountId_publishedAt_idx" ON "Post"("accountId", "publishedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Comment_externalCommentId_key" ON "Comment"("externalCommentId");

-- CreateIndex
CREATE INDEX "Comment_postId_publishedAt_idx" ON "Comment"("postId", "publishedAt");

-- CreateIndex
CREATE INDEX "Comment_parentCommentId_idx" ON "Comment"("parentCommentId");

-- CreateIndex
CREATE INDEX "CommentTriage_status_priority_idx" ON "CommentTriage"("status", "priority");

-- CreateIndex
CREATE INDEX "CommentTriage_category_idx" ON "CommentTriage"("category");

-- CreateIndex
CREATE INDEX "TriageOverride_commentId_idx" ON "TriageOverride"("commentId");

-- CreateIndex
CREATE INDEX "TriageOverride_createdAt_idx" ON "TriageOverride"("createdAt");

-- CreateIndex
CREATE INDEX "WebhookEventLog_receivedAt_idx" ON "WebhookEventLog"("receivedAt");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_actorEmail_idx" ON "AuditLog"("actorEmail");

-- CreateIndex
CREATE UNIQUE INDEX "BrandVoiceConfig_workspaceId_key" ON "BrandVoiceConfig"("workspaceId");

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformAccount" ADD CONSTRAINT "PlatformAccount_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Post" ADD CONSTRAINT "Post_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "PlatformAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_parentCommentId_fkey" FOREIGN KEY ("parentCommentId") REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommentTriage" ADD CONSTRAINT "CommentTriage_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

