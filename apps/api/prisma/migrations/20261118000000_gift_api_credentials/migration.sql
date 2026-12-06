-- API ID / hash подарочного аккаунта из админки
ALTER TABLE "GiftAccountSession" ADD COLUMN "apiId" INTEGER;
ALTER TABLE "GiftAccountSession" ADD COLUMN "apiHashEnc" TEXT;
