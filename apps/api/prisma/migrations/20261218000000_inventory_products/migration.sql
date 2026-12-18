-- Inventory products: per-prize delivery mode and optional automatic bot message.
ALTER TABLE "Prize" ADD COLUMN "withdrawMode" TEXT NOT NULL DEFAULT 'AUTO';
ALTER TABLE "Prize" ADD COLUMN "deliveryText" TEXT;
-- Preserve the existing safe behavior for unique NFTs: manual fulfillment unless an admin opts in.
UPDATE "Prize" SET "withdrawMode" = 'MANUAL' WHERE "type" = 'NFT';
