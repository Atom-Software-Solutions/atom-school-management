-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "support_mgt";

-- CreateEnum
CREATE TYPE "support_mgt"."ChatMessageRole" AS ENUM ('USER', 'ASSISTANT');

-- CreateEnum
CREATE TYPE "support_mgt"."SupportTicketCategory" AS ENUM ('HOW_TO', 'BUG', 'ACCOUNT', 'BILLING', 'OTHER');

-- CreateEnum
CREATE TYPE "support_mgt"."SupportTicketStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "support_mgt"."SupportTicketSource" AS ENUM ('CHAT', 'MANUAL');

-- CreateTable
CREATE TABLE "support_mgt"."ChatConversation" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "title" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_mgt"."ChatMessage" (
    "id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "role" "support_mgt"."ChatMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "page" TEXT,
    "model" TEXT,
    "stop_reason" TEXT,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "cache_read_tokens" INTEGER,
    "tool_calls" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_mgt"."ChatFeedback" (
    "id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "helpful" BOOLEAN NOT NULL,
    "comment" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatFeedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_mgt"."SupportTicket" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "school_id" TEXT,
    "user_id" TEXT,
    "conversation_id" TEXT,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" "support_mgt"."SupportTicketCategory" NOT NULL DEFAULT 'OTHER',
    "status" "support_mgt"."SupportTicketStatus" NOT NULL DEFAULT 'OPEN',
    "source" "support_mgt"."SupportTicketSource" NOT NULL DEFAULT 'CHAT',
    "emailed_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_mgt"."TicketComment" (
    "id" TEXT NOT NULL,
    "ticket_id" TEXT NOT NULL,
    "author_id" TEXT,
    "body" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TicketComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChatConversation_user_id_updated_at_idx" ON "support_mgt"."ChatConversation"("user_id", "updated_at");

-- CreateIndex
CREATE INDEX "ChatConversation_school_id_idx" ON "support_mgt"."ChatConversation"("school_id");

-- CreateIndex
CREATE INDEX "ChatMessage_conversation_id_created_at_idx" ON "support_mgt"."ChatMessage"("conversation_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ChatFeedback_message_id_key" ON "support_mgt"."ChatFeedback"("message_id");

-- CreateIndex
CREATE INDEX "ChatFeedback_helpful_created_at_idx" ON "support_mgt"."ChatFeedback"("helpful", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "SupportTicket_number_key" ON "support_mgt"."SupportTicket"("number");

-- CreateIndex
CREATE INDEX "SupportTicket_school_id_status_idx" ON "support_mgt"."SupportTicket"("school_id", "status");

-- CreateIndex
CREATE INDEX "SupportTicket_status_created_at_idx" ON "support_mgt"."SupportTicket"("status", "created_at");

-- CreateIndex
CREATE INDEX "SupportTicket_user_id_idx" ON "support_mgt"."SupportTicket"("user_id");

-- CreateIndex
CREATE INDEX "SupportTicket_emailed_at_idx" ON "support_mgt"."SupportTicket"("emailed_at");

-- CreateIndex
CREATE INDEX "TicketComment_ticket_id_created_at_idx" ON "support_mgt"."TicketComment"("ticket_id", "created_at");

-- AddForeignKey
ALTER TABLE "support_mgt"."ChatConversation" ADD CONSTRAINT "ChatConversation_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "user_mgt"."School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_mgt"."ChatConversation" ADD CONSTRAINT "ChatConversation_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_mgt"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_mgt"."ChatMessage" ADD CONSTRAINT "ChatMessage_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "support_mgt"."ChatConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_mgt"."ChatFeedback" ADD CONSTRAINT "ChatFeedback_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "support_mgt"."ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_mgt"."ChatFeedback" ADD CONSTRAINT "ChatFeedback_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_mgt"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_mgt"."SupportTicket" ADD CONSTRAINT "SupportTicket_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "user_mgt"."School"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_mgt"."SupportTicket" ADD CONSTRAINT "SupportTicket_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_mgt"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_mgt"."SupportTicket" ADD CONSTRAINT "SupportTicket_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "support_mgt"."ChatConversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_mgt"."TicketComment" ADD CONSTRAINT "TicketComment_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "support_mgt"."SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_mgt"."TicketComment" ADD CONSTRAINT "TicketComment_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "user_mgt"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

