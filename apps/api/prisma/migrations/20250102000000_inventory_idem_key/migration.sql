-- Ключ идемпотентности покупок подарков (защита от дублей в инвентаре)
ALTER TABLE "InventoryItem" ADD COLUMN "idemKey" TEXT;
CREATE UNIQUE INDEX "InventoryItem_idemKey_key" ON "InventoryItem"("idemKey");
