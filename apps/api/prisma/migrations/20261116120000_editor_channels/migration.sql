-- AlterTable
ALTER TABLE "GiveawayPrize" ADD COLUMN "customEmojiId" TEXT;
ALTER TABLE "GiveawayPrize" ADD COLUMN "customName" TEXT;

-- CreateTable
CREATE TABLE "BotChat" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "chatId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "username" TEXT,
    "type" TEXT NOT NULL,
    "botStatus" TEXT NOT NULL,
    "canPost" BOOLEAN NOT NULL DEFAULT false,
    "canInvite" BOOLEAN NOT NULL DEFAULT false,
    "inviteLink" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ButtonReward" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "spins" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Broadcast" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "parseMode" TEXT NOT NULL DEFAULT 'HTML',
    "mediaUrl" TEXT,
    "mediaType" TEXT,
    "sendDm" BOOLEAN NOT NULL DEFAULT true,
    "targetChatsJson" TEXT NOT NULL DEFAULT '[]',
    "postsJson" TEXT NOT NULL DEFAULT '[]',
    "buttonsJson" TEXT,
    "segmentJson" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "isTemplate" BOOLEAN NOT NULL DEFAULT false,
    "triggerKey" TEXT,
    "scheduledAt" DATETIME,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "total" INTEGER NOT NULL DEFAULT 0,
    "sent" INTEGER NOT NULL DEFAULT 0,
    "delivered" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "blocked" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Broadcast" ("blocked", "buttonsJson", "clicks", "createdAt", "createdBy", "delivered", "failed", "finishedAt", "id", "isTemplate", "mediaType", "mediaUrl", "parseMode", "scheduledAt", "segmentJson", "sent", "startedAt", "status", "text", "title", "total", "triggerKey", "updatedAt") SELECT "blocked", "buttonsJson", "clicks", "createdAt", "createdBy", "delivered", "failed", "finishedAt", "id", "isTemplate", "mediaType", "mediaUrl", "parseMode", "scheduledAt", "segmentJson", "sent", "startedAt", "status", "text", "title", "total", "triggerKey", "updatedAt" FROM "Broadcast";
DROP TABLE "Broadcast";
ALTER TABLE "new_Broadcast" RENAME TO "Broadcast";
CREATE UNIQUE INDEX "Broadcast_triggerKey_key" ON "Broadcast"("triggerKey");
CREATE INDEX "Broadcast_status_scheduledAt_idx" ON "Broadcast"("status", "scheduledAt");
CREATE TABLE "new_Giveaway" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "mediaUrl" TEXT,
    "mediaType" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "startsAt" DATETIME,
    "endsAt" DATETIME,
    "finishMode" TEXT NOT NULL DEFAULT 'DATE',
    "maxParticipants" INTEGER,
    "winnersCount" INTEGER NOT NULL DEFAULT 1,
    "conditionsJson" TEXT NOT NULL DEFAULT '{}',
    "autoAward" BOOLEAN NOT NULL DEFAULT true,
    "recheckOnFinish" BOOLEAN NOT NULL DEFAULT true,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "notifyOnPublish" BOOLEAN NOT NULL DEFAULT true,
    "postChatIds" TEXT NOT NULL DEFAULT '[]',
    "postResults" BOOLEAN NOT NULL DEFAULT true,
    "postsJson" TEXT NOT NULL DEFAULT '[]',
    "seedHash" TEXT,
    "seed" TEXT,
    "entriesCount" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" DATETIME,
    "finishedAt" DATETIME,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Giveaway" ("autoAward", "conditionsJson", "createdAt", "createdBy", "description", "endsAt", "entriesCount", "finishMode", "finishedAt", "id", "maxParticipants", "mediaType", "mediaUrl", "notifyOnPublish", "pinned", "publishedAt", "recheckOnFinish", "seed", "seedHash", "startsAt", "status", "title", "updatedAt", "winnersCount") SELECT "autoAward", "conditionsJson", "createdAt", "createdBy", "description", "endsAt", "entriesCount", "finishMode", "finishedAt", "id", "maxParticipants", "mediaType", "mediaUrl", "notifyOnPublish", "pinned", "publishedAt", "recheckOnFinish", "seed", "seedHash", "startsAt", "status", "title", "updatedAt", "winnersCount" FROM "Giveaway";
DROP TABLE "Giveaway";
ALTER TABLE "new_Giveaway" RENAME TO "Giveaway";
CREATE INDEX "Giveaway_status_endsAt_idx" ON "Giveaway"("status", "endsAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "BotChat_chatId_key" ON "BotChat"("chatId");

-- CreateIndex
CREATE UNIQUE INDEX "ButtonReward_key_userId_key" ON "ButtonReward"("key", "userId");

