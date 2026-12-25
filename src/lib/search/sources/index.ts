/**
 * 站内检索源注册表:新增站内资源 = 在 sources/ 下新增一个源文件(检索源 +
 * embedding 入库源声明)并在本文件登记;SEARCH_SOURCES 顺序即 /search 分组与
 * 引用拉链顺序(与 search-view#SEARCH_DOMAINS 对齐),EMBED_SOURCES 供 stale
 * 对账/孤儿清理/文本回填遍历。
 */
import type { EmbedSourceSpec } from "../embedding-source";
import type { RegisteredSource } from "../search-source";
import { postEmbedSource, postSource } from "./post";
import { pricingEmbedSource, pricingSource } from "./pricing";
import { repoEmbedSource, repoSource } from "./repo";
import { telegramEmbedSource, telegramSource } from "./telegram";

export const SEARCH_SOURCES: readonly RegisteredSource[] = [
  telegramSource,
  postSource,
  repoSource,
  pricingSource,
];

export const EMBED_SOURCES: readonly EmbedSourceSpec[] = [
  postEmbedSource,
  telegramEmbedSource,
  repoEmbedSource,
  pricingEmbedSource,
];
