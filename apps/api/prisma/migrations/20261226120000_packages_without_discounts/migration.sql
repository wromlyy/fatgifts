-- Пакеты прокрутов без бонусов, бейджей и оптовых скидок. Акционные наборы не трогаем.
-- Цена меняется только у пакетов по умолчанию, которые админ не правил: 10 звёзд за прокрут.
UPDATE "StarPackage" SET "priceStars" = 50 WHERE "isPromo" = false AND "spins" = 5 AND "bonusSpins" = 1 AND "priceStars" = 45;
UPDATE "StarPackage" SET "priceStars" = 100 WHERE "isPromo" = false AND "spins" = 10 AND "bonusSpins" = 3 AND "priceStars" = 85;
UPDATE "StarPackage" SET "priceStars" = 500 WHERE "isPromo" = false AND "spins" = 50 AND "bonusSpins" = 20 AND "priceStars" = 400;
UPDATE "StarPackage" SET "bonusSpins" = 0, "badge" = NULL WHERE "isPromo" = false;
