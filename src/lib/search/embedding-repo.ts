/**
 * embedding 向量仓(M20 批②;阶段 2 注册化):search_embedding 表唯一读写出口。
 * 向量列是 pgvector 自定义类型(Prisma Unsupported)——读写一律 raw SQL;
 * 各域源行的 stale 扫描/孤儿清理/文本拉取由 `EMBED_SOURCES` 注册表声明
 * (`sources/*.ts` 的 EmbedSourceSpec),本模块只负责执行与合并,不认识具体域。
 *
 * stale 判定:向量缺失或向量 updated_at 早于源行变更时钟(各域在 staleSql 里
 * 自述,如 telegram 无 updated_at 取 COALESCE(ai_ran_at, created_at))。
 */
import { Prisma } from "@prisma/client";

import { prisma } from "../db";
import { EMBEDDING_DIMS, type EmbedEntityType, serializeVector } from "./embedding";
import { EMBED_SOURCES } from "./sources";

export interface EmbedSourceRef {
  entityType: EmbedEntityType;
  entityId: bigint;
}

/** 待嵌/需重嵌源行(遍历各域 stale 声明,按源时钟倒序全局截 limit) */
export async function findStaleEmbedSources(limit: number): Promise<EmbedSourceRef[]> {
  const perSource = await Promise.all(
    EMBED_SOURCES.map(async (src) => {
      const rows = await prisma.$queryRaw<{ entity_id: bigint; src_updated: Date }[]>(
        src.staleSql(limit),
      );
      return rows.map((r) => ({
        entityType: src.entityType,
        entityId: r.entity_id,
        srcUpdated: r.src_updated,
      }));
    }),
  );
  return perSource
    .flat()
    .sort((a, b) => b.srcUpdated.getTime() - a.srcUpdated.getTime())
    .slice(0, limit)
    .map(({ entityType, entityId }) => ({ entityType, entityId }));
}

/** 孤儿向量清理(下架/软删/隐藏内容的向量;各域 cleanupSql 删除行数合计) */
export async function cleanupOrphanEmbeddings(): Promise<number> {
  const counts = await Promise.all(
    EMBED_SOURCES.map((src) => prisma.$executeRaw(src.cleanupSql())),
  );
  return counts.reduce((a, b) => a + b, 0);
}

export interface EmbedUpsertRow {
  entityType: EmbedEntityType;
  entityId: bigint;
  model: string;
  vector: number[];
}

/** 批量 upsert(ON CONFLICT 原位覆盖;分片控制单语句参数量) */
export async function upsertEmbeddings(rows: EmbedUpsertRow[]): Promise<void> {
  const CHUNK = 25;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    const values = slice.map(
      (r) =>
        Prisma.sql`(${r.entityType}, ${r.entityId}, ${r.model}, ${EMBEDDING_DIMS}, ${serializeVector(r.vector)}::vector)`,
    );
    await prisma.$executeRaw`
      INSERT INTO search_embedding (entity_type, entity_id, model, dims, embedding)
      VALUES ${Prisma.join(values)}
      ON CONFLICT (entity_type, entity_id) DO UPDATE
        SET model = EXCLUDED.model, dims = EXCLUDED.dims,
            embedding = EXCLUDED.embedding, updated_at = now()`;
  }
}

export interface VectorMatch {
  entityId: bigint;
  /** 余弦距离(0=同向;召回侧只排不显,无需转相似度) */
  distance: number;
}

/** 余弦近邻(检索查询侧入口;HNSW 分部索引,恒带 entity_type 等值) */
export async function topVectorMatches(
  entityType: EmbedEntityType,
  vector: number[],
  limit: number,
): Promise<VectorMatch[]> {
  const vec = serializeVector(vector);
  const rows = await prisma.$queryRaw<{ entity_id: bigint; distance: number }[]>(
    Prisma.sql`SELECT entity_id, embedding <=> ${vec}::vector AS distance
      FROM search_embedding WHERE entity_type = ${entityType}
      ORDER BY embedding <=> ${vec}::vector LIMIT ${limit}`,
  );
  return rows.map((r) => ({ entityId: r.entity_id, distance: r.distance }));
}
