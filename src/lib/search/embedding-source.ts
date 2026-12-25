/**
 * embedding 入库侧源声明(阶段 2):与检索源同文件共置,由
 * `sources/index.ts#EMBED_SOURCES` 汇总——新增站内资源 = sources/ 下一个源文件
 * (含本声明)即自动进 stale 对账、孤儿清理与批量回填,对账内核不硬编码域清单。
 *
 * 声明方以 Prisma.Sql 给出两段针对自己源表的语句片段:
 * - staleSql(limit):扫「缺向量或向量落后于源行变更」的可见源行,按源时钟倒序取
 *   limit 条(`entity_id, src_updated` 两列);
 * - cleanupSql():删除本域已不可见(下架/隐藏/软删)行的向量(孤儿清理);
 * 执行(对 search_embedding 的读写)仍收口在 `embedding-repo.ts`。
 */
import type { Prisma } from "@prisma/client";

import type { EmbedEntityType } from "./embedding";

export interface EmbedSourceSpec {
  entityType: EmbedEntityType;
  /** stale 源行:缺向量或 search_embedding.updated_at < 源行变更时钟;倒序 limit */
  staleSql(limit: number): Prisma.Sql;
  /** 孤儿向量清理:源行不再可见时删除其向量,返回删除行数 */
  cleanupSql(): Prisma.Sql;
  /** 批量取可见源行 → embedding 文本(不可见 id 缺位于 Map,调用方跳过) */
  fetchTexts(ids: bigint[]): Promise<Map<bigint, string>>;
}
