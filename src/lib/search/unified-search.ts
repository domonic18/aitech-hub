/**
 * 站内统一检索 service(K1/M20,arch/04 §3.2;注册式检索源内核):
 * 遍历 `SEARCH_SOURCES` 注册表(资讯 telegram / 教程 post / 项目 repo / 牌价 pricing …),
 * 每域:词项层 DB contains 候选 + 库内计数同事务快照 → JS 加权计分重排(title 3 >
 * 摘要 2 > 正文 1,search-view)→ 可选语义层查询向量化 + pgvector 余弦召回 →
 * RRF 融合(k=60,词法证据 tiebreak)。embedding 未绑定或调用失败 → 语义层整体
 * 降级,结果与单榜逐字节一致。
 *
 * 内核不认识任何具体资源/字段/业务词表:新资源在 `sources/` 下声明一个源文件并
 * 在注册表登记即可(字段含 label 展示名者自动获得「点名即命中该字段有值」语义,
 * 见 search-source#buildFieldConditions)。给人搜索 = 给智能体检索:同层供 K2 答案卡、
 * K2.5 agent 工具、K3 站点内容 MCP 与公众号问答(同源不漂移)。
 * 消费方 /search 与 answer 路由均 force-dynamic,构建期不执行,故不包 prerenderSafe。
 */
import { topVectorMatches } from "./embedding-repo";
import { embedQueryForSearch } from "./query-embedding";
import { buildFieldConditions, type SearchOptions, type SearchWhere } from "./search-source";
import {
  VECTOR_RECALL_LIMIT,
  type SearchDomain,
  type SearchGroup,
  type UnifiedSearchResult,
} from "./search-view";
import { SEARCH_SOURCES } from "./sources";
import { tokenizeQuery } from "./tokenize";

/**
 * 词项 × 字段 → Prisma OR contains insensitive 数组(纯函数,单测锚点;扁平字段用)。
 * 空词项返回 [](Prisma OR:[] 零行,调用方 searchAll 已提前短路,防御用)。
 */
export function buildTermOr(terms: string[], fields: readonly string[]): SearchWhere[] {
  const out: SearchWhere[] = [];
  for (const t of terms) {
    for (const f of fields) out.push({ [f]: { contains: t, mode: "insensitive" as const } });
  }
  return out;
}

function emptyResult(q: string, terms: string[]): UnifiedSearchResult {
  const groups = {} as Record<SearchDomain, SearchGroup>;
  for (const src of SEARCH_SOURCES) {
    groups[src.domain] = {
      domain: src.domain,
      label: src.label,
      tagKey: src.tagKey,
      total: 0,
      items: [],
      moreHref: src.moreHref,
      moreLabel: src.moreLabel,
    };
  }
  return { q, terms, total: 0, groups };
}

export async function searchAll(q: string, opts: SearchOptions = {}): Promise<UnifiedSearchResult> {
  const terms = tokenizeQuery(q);
  if (terms.length === 0) return emptyResult(q, terms);

  // 语义层先决:查询向量化(未绑定/失败 → null,双榜退化单榜,行为不回归)
  // M48 批B:向量化外呼不 await,与词项检索并发起跑——embed RTT 不再阻塞词项检索
  const vectorPromise = embedQueryForSearch(q);

  // 每域 where = 域可见性口径 + 词项条件(字段 path/label 语义由声明驱动)
  const scoped = SEARCH_SOURCES.map((src) => ({
    src,
    where: { ...src.scope(opts), OR: buildFieldConditions(terms, src.fields) },
  }));

  const [keywordResults, vector] = await Promise.all([
    Promise.all(scoped.map(({ src, where }) => src.fetchAndCount(where))),
    vectorPromise,
  ]);

  // 语义向量榜:仅声明了 semantic 的域参与;vector=null → 不触向量表(单榜退化)
  const vectorTops = await Promise.all(
    SEARCH_SOURCES.map((src) =>
      vector !== null && src.semanticEntityType !== null
        ? topVectorMatches(src.semanticEntityType, vector, VECTOR_RECALL_LIMIT)
        : Promise.resolve(null),
    ),
  );

  const fused = await Promise.all(
    SEARCH_SOURCES.map((src, i) =>
      src.fuse({
        keywordRows: keywordResults[i]![0],
        vectorTop: vectorTops[i] ?? null,
        terms,
        opts,
      }),
    ),
  );

  const groups = {} as Record<SearchDomain, SearchGroup>;
  let total = 0;
  SEARCH_SOURCES.forEach((src, i) => {
    const keywordTotal = keywordResults[i]![1];
    const extraTotal = fused[i]!.extraTotal;
    groups[src.domain] = {
      domain: src.domain,
      label: src.label,
      tagKey: src.tagKey,
      // 组头 total = 库内词项命中数 + 语义补召可见数
      total: keywordTotal + extraTotal,
      items: fused[i]!.items,
      moreHref: src.moreHref,
      moreLabel: src.moreLabel,
    };
    total += keywordTotal + extraTotal;
  });

  return { q, terms, total, groups };
}
