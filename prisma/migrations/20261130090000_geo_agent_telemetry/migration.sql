-- CreateTable
CREATE TABLE "stats_agent_daily" (
    "stat_date" DATE NOT NULL,
    "agent" VARCHAR(50) NOT NULL,
    "surface" VARCHAR(20) NOT NULL,
    "entity_kind" VARCHAR(20) NOT NULL,
    "entity_key" VARCHAR(100) NOT NULL,
    "status_class" VARCHAR(20) NOT NULL,
    "pv" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "stats_agent_daily_pkey" PRIMARY KEY ("stat_date","agent","surface","entity_kind","entity_key","status_class")
);

-- CreateTable
CREATE TABLE "stats_geo_citation_check" (
    "id" BIGSERIAL NOT NULL,
    "sample_date" DATE NOT NULL,
    "platform" VARCHAR(30) NOT NULL,
    "question" VARCHAR(500) NOT NULL,
    "cited" INTEGER NOT NULL DEFAULT 0,
    "cited_url" VARCHAR(500),
    "correct" INTEGER,
    "competitor_cited" VARCHAR(500),
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stats_geo_citation_check_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_stats_agent_daily_stat_date" ON "stats_agent_daily"("stat_date");

-- CreateIndex
CREATE INDEX "idx_stats_geo_citation_check_sample_date" ON "stats_geo_citation_check"("sample_date");

-- CreateIndex
CREATE INDEX "idx_stats_geo_citation_check_platform_sample_date" ON "stats_geo_citation_check"("platform", "sample_date");

