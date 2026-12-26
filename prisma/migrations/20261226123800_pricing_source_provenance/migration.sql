-- AlterTable
ALTER TABLE "coding_plan" ADD COLUMN     "source_key" VARCHAR(40);

-- AlterTable
ALTER TABLE "model_pricing" ADD COLUMN     "source_key" VARCHAR(40);

-- CreateIndex
CREATE INDEX "idx_coding_plan_source_key" ON "coding_plan"("source_key");

-- CreateIndex
CREATE INDEX "idx_model_pricing_source_key" ON "model_pricing"("source_key");

-- Backfill 1/2(模型行):变更史已记产出源键的,按该行最近一次变更史回填(精确 provenance)
UPDATE "model_pricing" mp
SET "source_key" = latest."source_key"
FROM (
    SELECT DISTINCT ON ("model_pricing_id") "model_pricing_id", "source_key"
    FROM "model_pricing_change"
    WHERE "source_key" IS NOT NULL AND "source_key" <> ''
    ORDER BY "model_pricing_id", "changed_at" DESC
) latest
WHERE mp."id" = latest."model_pricing_id"
  AND mp."source_key" IS NULL;

-- Backfill 2/2(模型 + 套餐):按采集落行时写入的 source_url 对齐 crawl_source(type=pricing)的当前 URL
-- (仅在该 URL 唯一归属一个牌价渠道时回填,防多源共 URL 误判);对不上留 null,读侧走推断兜底
UPDATE "model_pricing" mp
SET "source_key" = src."pricing_key"
FROM (
    SELECT "url", min("config"->>'pricingKey') AS "pricing_key"
    FROM "crawl_source"
    WHERE "type" = 'pricing'
      AND "config"->>'pricingKey' IS NOT NULL
      AND "config"->>'pricingKey' <> ''
    GROUP BY "url"
    HAVING count(*) = 1
) src
WHERE mp."source_url" = src."url"
  AND mp."source_key" IS NULL;

UPDATE "coding_plan" cp
SET "source_key" = src."pricing_key"
FROM (
    SELECT "url", min("config"->>'pricingKey') AS "pricing_key"
    FROM "crawl_source"
    WHERE "type" = 'pricing'
      AND "config"->>'pricingKey' IS NOT NULL
      AND "config"->>'pricingKey' <> ''
    GROUP BY "url"
    HAVING count(*) = 1
) src
WHERE cp."source_url" = src."url"
  AND cp."source_key" IS NULL;
