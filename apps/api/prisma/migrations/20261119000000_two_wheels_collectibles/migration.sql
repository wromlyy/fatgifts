-- CreateTable
CREATE TABLE "Collectible" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "emojiId" TEXT,
    "target" INTEGER NOT NULL DEFAULT 4,
    "rewardPrizeId" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "UserCollectible" (
    "userId" TEXT NOT NULL,
    "collectibleId" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("userId", "collectibleId"),
    CONSTRAINT "UserCollectible_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "UserCollectible_collectibleId_fkey" FOREIGN KEY ("collectibleId") REFERENCES "Collectible" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Prize" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "imageUrl" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "coinValue" INTEGER NOT NULL DEFAULT 0,
    "coinsAmount" INTEGER NOT NULL DEFAULT 0,
    "premiumWeightPpm" INTEGER NOT NULL DEFAULT 0,
    "collectibleId" TEXT,
    "weightPpm" INTEGER NOT NULL DEFAULT 0,
    "stock" INTEGER,
    "telegramGiftId" TEXT,
    "starCost" INTEGER NOT NULL DEFAULT 0,
    "withdrawable" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "visualWeight" INTEGER NOT NULL DEFAULT 10,
    "color" TEXT,
    "dailyLimit" INTEGER,
    "weeklyLimit" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Prize" ("coinValue", "coinsAmount", "color", "createdAt", "dailyLimit", "enabled", "id", "imageUrl", "name", "slug", "sortOrder", "starCost", "stock", "telegramGiftId", "type", "updatedAt", "visualWeight", "weeklyLimit", "weightPpm", "withdrawable") SELECT "coinValue", "coinsAmount", "color", "createdAt", "dailyLimit", "enabled", "id", "imageUrl", "name", "slug", "sortOrder", "starCost", "stock", "telegramGiftId", "type", "updatedAt", "visualWeight", "weeklyLimit", "weightPpm", "withdrawable" FROM "Prize";
DROP TABLE "Prize";
ALTER TABLE "new_Prize" RENAME TO "Prize";
CREATE UNIQUE INDEX "Prize_slug_key" ON "Prize"("slug");
CREATE INDEX "Prize_enabled_sortOrder_idx" ON "Prize"("enabled", "sortOrder");
CREATE TABLE "new_WheelSector" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "prizeId" TEXT NOT NULL,
    "wheel" TEXT NOT NULL DEFAULT 'REGULAR',
    "position" INTEGER NOT NULL,
    "visualWeight" INTEGER NOT NULL DEFAULT 10,
    "label" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WheelSector_prizeId_fkey" FOREIGN KEY ("prizeId") REFERENCES "Prize" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_WheelSector" ("createdAt", "enabled", "id", "label", "position", "prizeId", "updatedAt", "visualWeight") SELECT "createdAt", "enabled", "id", "label", "position", "prizeId", "updatedAt", "visualWeight" FROM "WheelSector";
DROP TABLE "WheelSector";
ALTER TABLE "new_WheelSector" RENAME TO "WheelSector";
CREATE INDEX "WheelSector_wheel_position_idx" ON "WheelSector"("wheel", "position");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "Collectible_slug_key" ON "Collectible"("slug");


-- Данные: «Кепки» становятся первой коллекцией, накопленные кепки игроков переносятся.
INSERT INTO "Collectible" ("id", "slug", "name", "emojiId", "target", "rewardPrizeId", "enabled", "sortOrder", "createdAt", "updatedAt")
SELECT 'caps', 'caps', 'Кепки', '5400365459923049246', 4, (SELECT "id" FROM "Prize" WHERE "slug" = 'bear'), true, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "Collectible" WHERE "id" = 'caps');
INSERT INTO "UserCollectible" ("userId", "collectibleId", "count") SELECT "id", 'caps', "caps" FROM "User" WHERE "caps" > 0;
UPDATE "Prize" SET "collectibleId" = 'caps' WHERE "type" = 'CAPS' AND "collectibleId" IS NULL;
