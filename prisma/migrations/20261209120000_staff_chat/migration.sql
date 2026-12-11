-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "chat_mgt";

-- CreateEnum
CREATE TYPE "chat_mgt"."StaffChatKind" AS ENUM ('DM', 'PRIVATE_GROUP', 'PUBLIC_GROUP');

-- CreateEnum
CREATE TYPE "chat_mgt"."StaffChatRole" AS ENUM ('OWNER', 'MEMBER');

-- CreateTable
CREATE TABLE "chat_mgt"."StaffChat" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "kind" "chat_mgt"."StaffChatKind" NOT NULL,
    "name" TEXT,
    "description" TEXT,
    "dm_key" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "last_message_at" TIMESTAMP(3),

    CONSTRAINT "StaffChat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_mgt"."StaffChatMember" (
    "id" TEXT NOT NULL,
    "chat_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" "chat_mgt"."StaffChatRole" NOT NULL DEFAULT 'MEMBER',
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" TIMESTAMP(3),
    "last_read_at" TIMESTAMP(3),

    CONSTRAINT "StaffChatMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_mgt"."StaffChatMessage" (
    "id" TEXT NOT NULL,
    "chat_id" TEXT NOT NULL,
    "sender_id" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "reply_to_id" TEXT,
    "mentions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "attachments" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "edited_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "StaffChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_mgt"."StaffChatReaction" (
    "id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffChatReaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StaffChat_school_id_kind_idx" ON "chat_mgt"."StaffChat"("school_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "StaffChat_school_id_dm_key_key" ON "chat_mgt"."StaffChat"("school_id", "dm_key");

-- CreateIndex
CREATE INDEX "StaffChatMember_user_id_idx" ON "chat_mgt"."StaffChatMember"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "StaffChatMember_chat_id_user_id_key" ON "chat_mgt"."StaffChatMember"("chat_id", "user_id");

-- CreateIndex
CREATE INDEX "StaffChatMessage_chat_id_created_at_idx" ON "chat_mgt"."StaffChatMessage"("chat_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "StaffChatReaction_message_id_user_id_emoji_key" ON "chat_mgt"."StaffChatReaction"("message_id", "user_id", "emoji");

-- AddForeignKey
ALTER TABLE "chat_mgt"."StaffChat" ADD CONSTRAINT "StaffChat_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "user_mgt"."School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_mgt"."StaffChat" ADD CONSTRAINT "StaffChat_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "user_mgt"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_mgt"."StaffChatMember" ADD CONSTRAINT "StaffChatMember_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "chat_mgt"."StaffChat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_mgt"."StaffChatMember" ADD CONSTRAINT "StaffChatMember_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_mgt"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_mgt"."StaffChatMessage" ADD CONSTRAINT "StaffChatMessage_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "chat_mgt"."StaffChat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_mgt"."StaffChatMessage" ADD CONSTRAINT "StaffChatMessage_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "user_mgt"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_mgt"."StaffChatMessage" ADD CONSTRAINT "StaffChatMessage_reply_to_id_fkey" FOREIGN KEY ("reply_to_id") REFERENCES "chat_mgt"."StaffChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_mgt"."StaffChatReaction" ADD CONSTRAINT "StaffChatReaction_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "chat_mgt"."StaffChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_mgt"."StaffChatReaction" ADD CONSTRAINT "StaffChatReaction_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_mgt"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

