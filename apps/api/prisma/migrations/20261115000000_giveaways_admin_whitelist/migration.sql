-- AlterTable
ALTER TABLE "AdminUser" ADD COLUMN "addedBy" TEXT;

-- CreateTable
CREATE TABLE "Giveaway" (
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
    "seedHash" TEXT,
    "seed" TEXT,
    "entriesCount" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" DATETIME,
    "finishedAt" DATETIME,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "GiveawayPrize" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "giveawayId" TEXT NOT NULL,
    "placeFrom" INTEGER NOT NULL,
    "placeTo" INTEGER NOT NULL,
    "prizeId" TEXT,
    "coins" INTEGER NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "GiveawayPrize_giveawayId_fkey" FOREIGN KEY ("giveawayId") REFERENCES "Giveaway" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "GiveawayPrize_prizeId_fkey" FOREIGN KEY ("prizeId") REFERENCES "Prize" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "GiveawayEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "giveawayId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "ticket" INTEGER NOT NULL,
    "paymentId" TEXT,
    "feePaid" INTEGER NOT NULL DEFAULT 0,
    "place" INTEGER,
    "prizeId" TEXT,
    "coinsWon" INTEGER NOT NULL DEFAULT 0,
    "inventoryItemId" TEXT,
    "disqualified" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GiveawayEntry_giveawayId_fkey" FOREIGN KEY ("giveawayId") REFERENCES "Giveaway" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "GiveawayEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "Giveaway_status_endsAt_idx" ON "Giveaway"("status", "endsAt");

-- CreateIndex
CREATE INDEX "GiveawayPrize_giveawayId_idx" ON "GiveawayPrize"("giveawayId");

-- CreateIndex
CREATE UNIQUE INDEX "GiveawayEntry_paymentId_key" ON "GiveawayEntry"("paymentId");

-- CreateIndex
CREATE INDEX "GiveawayEntry_userId_createdAt_idx" ON "GiveawayEntry"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "GiveawayEntry_giveawayId_userId_key" ON "GiveawayEntry"("giveawayId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "GiveawayEntry_giveawayId_ticket_key" ON "GiveawayEntry"("giveawayId", "ticket");

