/**
 * 资讯域(telegram)检索源:可见性 + AI 解读终态口径;mediaType 形态过滤下推到
 * 词项与语义补取两侧(后置过滤会因分页截断漏召回,且语义召回会绕过形态过滤)。
 * 同文件声明 embedding 入库源(stale/孤儿/文本构造;源时钟取 AI 解读完成或入库时间)。
 */
import { Prisma } from "@prisma/client";

import { prisma } from "../../db";
import { TELEGRAM_AI_TERMINAL } from "../../telegram/constants";
import { FEED_MEDIA_FILTERS, type FeedMediaFilter } from "../../telegram/feed-view";
import { joinCapped } from "../embedding";
import type { EmbedSourceSpec } from "../embedding-source";
import { CANDIDATE_LIMIT } from "../fuse-domain";
import { defineSearchSource, type SearchOptions, type SearchWhere } from "../search-source";
import {
  telegramScoreFields,
  toTelegramHit,
  type TelegramRow,
  type TelegramSearchHit,
} from "../search-view";

export interface TelegramEmbedSource {
  title: string | null;
  summary: string;
  aiSummary: string | null;
  aiTopic: string | null;
}

export function buildTelegramEmbedText(s: TelegramEmbedSource): string {
  return joinCapped([s.title ?? "", s.aiTopic ?? "", s.aiSummary ?? "", s.summary]);
}

export const telegramEmbedSource: EmbedSourceSpec = {
  entityType: "telegram",
  staleSql: (limit) => Prisma.sql`
    SELECT t.id AS entity_id, COALESCE(t.ai_ran_at, t.created_at) AS src_updated
      FROM telegram t
      LEFT JOIN search_embedding e ON e.entity_type = 'telegram' AND e.entity_id = t.id
     WHERE t.status = 'visible'
       AND (e.id IS NULL OR e.updated_at < COALESCE(t.ai_ran_at, t.created_at))
     ORDER BY COALESCE(t.ai_ran_at, t.created_at) DESC LIMIT ${limit}`,
  cleanupSql: () => Prisma.sql`
    DELETE FROM search_embedding e
     WHERE e.entity_type = 'telegram'
       AND NOT EXISTS (
         SELECT 1 FROM telegram t WHERE t.id = e.entity_id AND t.status = 'visible')`,
  async fetchTexts(ids) {
    const rows = await prisma.telegram.findMany({
      where: { id: { in: ids }, status: "visible" },
      select: { id: true, title: true, summary: true, aiSummary: true, aiTopic: true },
    });
    return new Map(rows.map((r) => [r.id, buildTelegramEmbedText(r)]));
  },
};

const tgSelect = {
  id: true,
  title: true,
  summary: true,
  url: true,
  publishedAt: true,
  createdAt: true,
  mediaType: true,
  videoPlatform: true,
  videoBlogger: true,
  videoCoverUrl: true,
  videoDuration: true,
  videoEngagement: true,
  aiTopic: true,
  aiSummary: true,
  aiKeywords: true,
  aiNote: true,
  source: { select: { name: true, type: true } },
} as const;

/** 可见性口径(词项 where 与语义补取共用):仅 AI 解读终态行可见 + 形态下推 */
export function telegramVisibleScope(opts: SearchOptions): SearchWhere {
  const media: FeedMediaFilter = FEED_MEDIA_FILTERS.includes(opts.mediaType as FeedMediaFilter)
    ? (opts.mediaType as FeedMediaFilter)
    : "all";
  return {
    status: "visible",
    // 与公开读侧同口径:仅 AI 解读终态行可见(pending/failed 不上屏)
    aiStatus: { in: [...TELEGRAM_AI_TERMINAL] },
    ...(media !== "all" ? { mediaType: media } : {}),
  };
}

const tgOrderBy = [{ publishedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }] as const;

export const telegramSource = defineSearchSource<TelegramRow, TelegramSearchHit>({
  domain: "telegram",
  label: "资讯",
  tagKey: "TELEGRAMS",
  moreHref: "/telegram/",
  moreLabel: "进入电报流 →",
  limit: 6,
  // aiNote 解读笔记(M26)入检索域:视频条的核心解读正文在此列,不入则搜不到
  fields: [
    { path: "title" },
    { path: "summary" },
    { path: "aiSummary" },
    { path: "aiTopic" },
    { path: "aiNote" },
  ],
  scope: telegramVisibleScope,
  async fetchAndCount(where) {
    const w = where as Prisma.TelegramWhereInput;
    const [rows, total] = await prisma.$transaction([
      prisma.telegram.findMany({
        where: w,
        select: tgSelect,
        orderBy: [...tgOrderBy],
        take: CANDIDATE_LIMIT,
      }),
      prisma.telegram.count({ where: w }),
    ]);
    return [rows as TelegramRow[], total];
  },
  scoreFields: telegramScoreFields,
  rankFields: (r) => ({
    id: r.id.toString(),
    dateIso: (r.publishedAt ?? r.createdAt).toISOString(),
  }),
  toHit: toTelegramHit,
  semantic: {
    entityType: "telegram",
    fetchRows: (ids, opts) =>
      prisma.telegram.findMany({
        where: {
          ...(telegramVisibleScope(opts) as Prisma.TelegramWhereInput),
          id: { in: ids },
        },
        select: tgSelect,
      }) as Promise<TelegramRow[]>,
  },
});
