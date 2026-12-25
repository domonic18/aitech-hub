/**
 * 项目域(github_repo)检索源:display 口径;repo.id 为 Int,语义补取侧
 * 向量表 entity_id bigint → 需转 Number。同文件声明 embedding 入库源。
 */
import { Prisma } from "@prisma/client";

import { prisma } from "../../db";
import { EMBED_BODY_MAX, joinCapped, stripMarkdownForEmbed } from "../embedding";
import type { EmbedSourceSpec } from "../embedding-source";
import { CANDIDATE_LIMIT } from "../fuse-domain";
import { defineSearchSource } from "../search-source";
import { repoScoreFields, toRepoHit, type RepoRow, type RepoSearchHit } from "../search-view";

export interface RepoEmbedSource {
  fullName: string;
  description: string | null;
  readmeMd: string | null;
}

export function buildRepoEmbedText(s: RepoEmbedSource): string {
  return joinCapped([
    s.fullName,
    s.description ?? "",
    stripMarkdownForEmbed(s.readmeMd ?? "").slice(0, EMBED_BODY_MAX),
  ]);
}

export const repoEmbedSource: EmbedSourceSpec = {
  entityType: "repo",
  staleSql: (limit) => Prisma.sql`
    SELECT r.id AS entity_id, r.updated_at AS src_updated
      FROM github_repo r
      LEFT JOIN search_embedding e ON e.entity_type = 'repo' AND e.entity_id = r.id
     WHERE r.display = true AND (e.id IS NULL OR e.updated_at < r.updated_at)
     ORDER BY r.updated_at DESC LIMIT ${limit}`,
  cleanupSql: () => Prisma.sql`
    DELETE FROM search_embedding e
     WHERE e.entity_type = 'repo'
       AND NOT EXISTS (
         SELECT 1 FROM github_repo r WHERE r.id = e.entity_id AND r.display = true)`,
  async fetchTexts(ids) {
    const rows = await prisma.githubRepo.findMany({
      where: { id: { in: ids.map(Number) }, display: true }, // repo.id Int,向量表侧 bigint
      select: { id: true, fullName: true, description: true, readmeMd: true },
    });
    return new Map(rows.map((r) => [BigInt(r.id), buildRepoEmbedText(r)]));
  },
};

const repoSelect = {
  id: true,
  fullName: true,
  description: true,
  stars: true,
  language: true,
  topics: true,
  htmlUrl: true,
  updatedAt: true,
  _count: { select: { posts: true } },
} as const;

export const repoSource = defineSearchSource<RepoRow, RepoSearchHit>({
  domain: "repo",
  label: "项目",
  tagKey: "REPOS",
  moreHref: "/projects/",
  moreLabel: "全部项目 →",
  limit: 4,
  fields: [{ path: "fullName" }, { path: "description" }, { path: "readmeMd" }],
  scope: () => ({ display: true }),
  async fetchAndCount(where) {
    const w = where as Prisma.GithubRepoWhereInput;
    const [rows, total] = await prisma.$transaction([
      prisma.githubRepo.findMany({
        where: w,
        select: repoSelect,
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: CANDIDATE_LIMIT,
      }),
      prisma.githubRepo.count({ where: w }),
    ]);
    return [rows as RepoRow[], total];
  },
  scoreFields: repoScoreFields,
  rankFields: (r) => ({ id: String(r.id), dateIso: r.updatedAt.toISOString() }),
  toHit: toRepoHit,
  semantic: {
    entityType: "repo",
    fetchRows: (ids) =>
      prisma.githubRepo.findMany({
        // repo.id Int,向量表侧 entity_id bigint
        where: { display: true, id: { in: ids.map(Number) } },
        select: repoSelect,
      }) as Promise<RepoRow[]>,
  },
});
