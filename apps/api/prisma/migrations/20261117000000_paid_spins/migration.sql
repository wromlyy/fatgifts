-- Прокруты, купленные за Telegram Stars, учитываются отдельно (шанс ×N)
ALTER TABLE "User" ADD COLUMN "paidSpins" INTEGER NOT NULL DEFAULT 0;
