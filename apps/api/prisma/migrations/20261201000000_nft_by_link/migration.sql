-- AlterTable
ALTER TABLE "Prize" ADD COLUMN "nftAttrsJson" TEXT;
ALTER TABLE "Prize" ADD COLUMN "nftBackdrop" TEXT;
ALTER TABLE "Prize" ADD COLUMN "nftModel" TEXT;
ALTER TABLE "Prize" ADD COLUMN "nftNumber" INTEGER;
ALTER TABLE "Prize" ADD COLUMN "nftSlug" TEXT;
ALTER TABLE "Prize" ADD COLUMN "nftSymbol" TEXT;
ALTER TABLE "Prize" ADD COLUMN "nftUrl" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Prize_nftSlug_nftNumber_key" ON "Prize"("nftSlug", "nftNumber");

