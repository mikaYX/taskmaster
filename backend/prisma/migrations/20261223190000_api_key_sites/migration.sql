-- Additive: existing keys keep an empty list, which leaves their access unchanged.
-- Roll back with: ALTER TABLE "api_keys" DROP COLUMN "site_ids";
ALTER TABLE "api_keys" ADD COLUMN "site_ids" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
