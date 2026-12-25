/**
 * 注册式检索源(站内搜索通用内核):每个站内资源声明一份 SearchSourceSpec,
 * 经 defineSearchSource 收成类型擦除的 RegisteredSource,由 unified-search 遍历。
 * 内核不认识任何具体资源/字段/词表——新增资源 = sources/ 下新增一个源文件 +
 * 在 SEARCH_SOURCES 登记;前端配一个命中卡组件(缺省可用通用卡)。
 *
 * 字段 label 机制(通用,替代业务同义词表):字段可声明展示名(如 freeTier 的
 * 「免费额度」,取自领域侧单一出处)——检索词命中展示名(双向子串)时,该字段的
 * SQL 条件退化为「字段有值」(not null),即用户点名的字段存在就命中;领域侧
 * 把对应展示名并入计分文本,权重口径与其余字段一致。
 */
import type { VectorMatch } from "./embedding-repo";
import type { EmbedEntityType } from "./embedding";
import { fuseDomain } from "./fuse-domain";
import type { RankedFields, ScoreFields, SearchDomain, SearchHit } from "./search-view";
import type { FeedMediaFilter } from "../telegram/feed-view";

/** 检索选项(域通用;域自有过滤键在此扩展,缺省 undefined) */
export interface SearchOptions {
  mediaType?: FeedMediaFilter;
}

/** Prisma where 片段(由引擎拼装:scope + OR 词项条件) */
export type SearchWhere = Record<string, unknown>;

/** 检索字段声明:path=Prisma 字段路径(支持 "relation.field" 嵌套);label=展示名 */
export interface SearchField {
  path: string;
  label?: string;
}

/** 单个资源源的完整声明 */
export interface SearchSourceSpec<Row, Hit extends SearchHit> {
  domain: SearchDomain;
  label: string;
  tagKey: string;
  moreHref: string;
  moreLabel: string;
  /** 组内展示限量 */
  limit: number;
  /** 词项检索字段(有序:决定 OR 条件与 label 语义) */
  fields: readonly SearchField[];
  /** 可见性 + 域自有过滤(不含词项 OR;词项 OR 由引擎追加) */
  scope(opts: SearchOptions): SearchWhere;
  /** 候选(词项 where, take=CANDIDATE_LIMIT)与库内命中数,同快照 */
  fetchAndCount(where: SearchWhere): Promise<[Row[], number]>;
  /** 行 → 计分桶(title 3 / summary 2 / body 1) */
  scoreFields(row: Row): ScoreFields;
  /** 行 → 排序 tiebreak(id、dateIso) */
  rankFields(row: Row): RankedFields;
  /** 行 → 命中视图 */
  toHit(row: Row & { hitPct: number }): Hit;
  /** 可选语义层(有 embeddings 的域才声明;缺省纯词项) */
  semantic?: {
    entityType: EmbedEntityType;
    /** 同可见性条件补取纯语义命中行(已下架/隐藏自然缺位) */
    fetchRows(ids: bigint[], opts: SearchOptions): Promise<Row[]>;
  };
}

/** 内核消费的类型擦除形态 */
export interface RegisteredSource {
  domain: SearchDomain;
  label: string;
  tagKey: string;
  moreHref: string;
  moreLabel: string;
  limit: number;
  fields: readonly SearchField[];
  scope(opts: SearchOptions): SearchWhere;
  fetchAndCount(where: SearchWhere): Promise<[unknown[], number]>;
  semanticEntityType: EmbedEntityType | null;
  fuse(args: {
    keywordRows: unknown[];
    vectorTop: VectorMatch[] | null;
    terms: string[];
    opts: SearchOptions;
  }): Promise<{ items: SearchHit[]; extraTotal: number }>;
}

/** 词项命中字段展示名(双向子串,单词项长度下限 2 防单字过宽) */
function labelMatches(term: string, label: string): boolean {
  const t = term.toLowerCase();
  const l = label.toLowerCase();
  return t.length >= 2 && (l.includes(t) || t.includes(l));
}

/** "a.b" → { a: { b: cond } }(Prisma 关系/标量路径通用) */
export function nestField(path: string, cond: unknown): SearchWhere {
  const parts = path.split(".");
  let acc: unknown = cond;
  for (let i = parts.length - 1; i >= 0; i -= 1) acc = { [parts[i]!]: acc };
  return acc as SearchWhere;
}

/** 词项 × 字段 → Prisma OR 条件数组(纯函数,单测锚点) */
export function buildFieldConditions(
  terms: readonly string[],
  fields: readonly SearchField[],
): SearchWhere[] {
  const out: SearchWhere[] = [];
  for (const t of terms) {
    for (const f of fields) {
      const cond =
        f.label !== undefined && labelMatches(t, f.label)
          ? { not: null }
          : { contains: t, mode: "insensitive" as const };
      out.push(nestField(f.path, cond));
    }
  }
  return out;
}

/** 声明 → 内核可遍历的注册源(类型擦除收口于此;域内仍全类型安全) */
export function defineSearchSource<Row, Hit extends SearchHit>(
  spec: SearchSourceSpec<Row, Hit>,
): RegisteredSource {
  const fetchSemanticRows: (ids: bigint[], opts: SearchOptions) => Promise<Row[]> = spec.semantic
    ? (ids, opts) => spec.semantic!.fetchRows(ids, opts)
    : async () => [];
  return {
    domain: spec.domain,
    label: spec.label,
    tagKey: spec.tagKey,
    moreHref: spec.moreHref,
    moreLabel: spec.moreLabel,
    limit: spec.limit,
    fields: spec.fields,
    scope: spec.scope,
    fetchAndCount: (where) => spec.fetchAndCount(where),
    semanticEntityType: spec.semantic?.entityType ?? null,
    fuse: ({ keywordRows, vectorTop, terms, opts }) =>
      fuseDomain<Row, Hit>({
        keywordRows: keywordRows as Row[],
        vectorTop,
        terms,
        limit: spec.limit,
        fieldOf: (r) => ({ ...spec.scoreFields(r), ...spec.rankFields(r) }),
        toHit: spec.toHit,
        fetchSemanticRows: (ids) => fetchSemanticRows(ids, opts),
      }),
  };
}
