/**
 * 教程域(content_post)检索源:PUBLISHED 口径;语义补取同可见性(无词项 OR)。
 * 同文件声明 embedding 入库源(stale/孤儿/文本构造)。
 */
import { Prisma } from "@prisma/client";

import { prisma } from "../../db";
import { PUBLISHED } from "../../content/posts";
import { EMBED_BODY_MAX, joinCapped, stripMarkdownForEmbed } from "../embedding";
import type { EmbedSourceSpec } from "../embedding-source";
import { CANDIDATE_LIMIT } from "../fuse-domain";
import { defineSearchSource } from "../search-source";
import { postScoreFields, toPostHit, type PostRow, type PostSearchHit } from "../search-view";

export interface PostEmbedSource {
  title: string;
  excerpt: string | null;
  contentMd: string | null;
}

export function buildPostEmbedText(s: PostEmbedSource): string {
  return joinCapped([
    s.title,
    s.excerpt ?? "",
    stripMarkdownForEmbed(s.contentMd ?? "").slice(0, EMBED_BODY_MAX),
  ]);
}

export const postEmbedSource: EmbedSourceSpec = {
  entityType: "post",
  staleSql: (limit) => Prisma.sql`
    SELECT p.id AS entity_id, p.updated_at AS src_updated
      FROM content_post p
      LEFT JOIN search_embedding e ON e.entity_type = 'post' AND e.entity_id = p.id
     WHERE p.status = 'published' AND (e.id IS NULL OR e.updated_at < p.updated_at)
     ORDER BY p.updated_at DESC LIMIT ${limit}`,
  cleanupSql: () => Prisma.sql`
    DELETE FROM search_embedding e
     WHERE e.entity_type = 'post'
       AND NOT EXISTS (
         SELECT 1 FROM content_post p WHERE p.id = e.entity_id AND p.status = 'published')`,
  async fetchTexts(ids) {
    const rows = await prisma.post.findMany({
      where: { id: { in: ids }, status: "published" },
      select: { id: true, title: true, excerpt: true, contentMd: true },
    });
    return new Map(rows.map((r) => [r.id, buildPostEmbedText(r)]));
  },
};

const postSelect = {
  id: true,
  slug: true,
  title: true,
  excerpt: true,
  viewsCount: true,
  publishedAt: true,
  tags: { select: { tag: { select: { name: true } } } },
} as const;

export const postSource = defineSearchSource<PostRow, PostSearchHit>({
  domain: "post",
  label: "教程",
  tagKey: "ARTICLES",
  moreHref: "/articles/",
  moreLabel: "全部文章 →",
  limit: 4,
  fields: [{ path: "title" }, { path: "excerpt" }, { path: "contentMd" }],
  scope: () => PUBLISHED,
  async fetchAndCount(where) {
    const w = where as Prisma.PostWhereInput;
    const [rows, total] = await prisma.$transaction([
      prisma.post.findMany({
        where: w,
        select: postSelect,
        orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
        take: CANDIDATE_LIMIT,
      }),
      prisma.post.count({ where: w }),
    ]);
    return [rows as PostRow[], total];
  },
  scoreFields: postScoreFields,
  rankFields: (r) => ({
    id: r.id.toString(),
    dateIso: r.publishedAt ? r.publishedAt.toISOString() : null,
  }),
  toHit: toPostHit,
  semantic: {
    entityType: "post",
    fetchRows: (ids) =>
      prisma.post.findMany({
        where: { ...(PUBLISHED as Prisma.PostWhereInput), id: { in: ids } },
        select: postSelect,
      }) as Promise<PostRow[]>,
  },
});
