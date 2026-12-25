/**
 * 混合检索 embedding 共享层(M20 批②,arch/04 §3.2):维度常量、pgvector 文本
 * 序列化、markdown 清洗与文本拼接截断(纯函数,单测锚点)。
 * 各域的 embedding 文本构造与入库声明归各检索源文件(`sources/*.ts` 的
 * EmbedSourceSpec),内核不认识具体资源。
 * 文本取向:标题/摘要权重最高靠前置;正文轻清洗(markdown 剥标记留文字),
 * 尾部截断——embedding-3 输入上限 8k token,4k 字符(中文≈4k token)留足余量。
 */

export const EMBEDDING_DIMS = 1024; // embedding-3 支持档 256/512/1024/2048 取衡

/**
 * 向量实体类型(search_embedding.entity_type,varchar(20)):由各检索源在
 * EmbedSourceSpec 里自报,注册表汇总——内核不维护域清单,新增域零改动。
 */
export type EmbedEntityType = string;

/** 正文/README 参与 embedding 的最大字符数(整体上限见 EMBED_TEXT_MAX) */
export const EMBED_BODY_MAX = 3500;
/** 单条 embedding 文本总上限 */
export const EMBED_TEXT_MAX = 4000;

/** number[] → pgvector 文本字面量('[a,b,…]')(raw SQL 参数化前的唯一出口) */
export function serializeVector(v: number[]): string {
  if (v.length !== EMBEDDING_DIMS) {
    throw new Error(`向量维度不符(期望 ${EMBEDDING_DIMS},实际 ${v.length})`);
  }
  return `[${v.join(",")}]`;
}

/** markdown → 纯文本:图片剥离、链接留文字、代码留内容去标记、装饰符折叠 */
export function stripMarkdownForEmbed(md: string): string {
  return md
    .replace(/```[a-zA-Z0-9_-]*\n?/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/[#>*_~|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 拼接 + 截断(空段剔除;总长超限尾部丢字,不抛错——embedding 文本允许不完整) */
export function joinCapped(parts: string[]): string {
  const joined = parts
    .map((p) => p.trim())
    .filter((p) => p !== "")
    .join("\n");
  return joined.slice(0, EMBED_TEXT_MAX);
}
