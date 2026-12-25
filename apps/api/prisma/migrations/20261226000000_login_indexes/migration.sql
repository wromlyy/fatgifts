CREATE INDEX IF NOT EXISTS "User_totalSpins_idx" ON "User"("totalSpins");
CREATE INDEX IF NOT EXISTS "User_registrationIp_createdAt_idx" ON "User"("registrationIp", "createdAt");
