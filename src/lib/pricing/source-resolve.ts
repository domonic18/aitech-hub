/**
 * 源↔行解析(M79;2026-12-26 补 provenance 优先,#358 系统修):牌价「采集源」与
 * 「产出行」的对应关系,单一出处。
 *
 * 演进教训(#358):M79 按 providerKey + 产出面推断归属,解决了聚合源(词元所)
 * 一行多 vendor 连不上源的问题,但 providerKey 是**厂商级**键、产出面只有
 * model/plan 两档——同厂商同产出面的兄弟产品线(可灵视频/可灵图片共用
 * kuaishou-kling + model)撞键,Map 后写覆盖前写,13 行全被记到图片源、视频源
 * 显示 0 行。根因不是某个源填错,而是**归属靠读侧推断**且撞键不报错。
 *
 * 通用机制(搜索索引的 provenance 纪律):文档在入库时就记下它来自哪个源
 * (行上 `source_key` = 注册表 def.key,采集落库时写入),读侧/闸门/按源下架
 * 一律**先按 provenance 精确定位**,查不到才走推断兜底(未回填的存量行 /
 * 后台手建行)。推断键撞车时 fail-closed 返 undefined(不猜、不静默覆盖),
 * 由调用方如实处理(计数不计 / 闸门拒 / 下架不圈),并由健康巡查把
 * 「采集成功解析出 N 行但归属 0 行」作为通用不变量告警。
 *
 * 三个消费方共用本模块,口径永不分叉:
 * - health.ts(源健康与产出分布计数)
 * - review-gate.ts(终审闸门的「源不健康拒」)
 * - offline-source.ts(按源下架圈行)
 *
 * 新增数据源的扩展点:source-registry 的 def 声明 providerKey(与采集器落行的
 * providerKey 同一空间,PROVIDER_SEEDS 里登记);落库自动写 source_key,
 * 行侧零改动即自动对齐。
 */

/** 解析用源形状(health 读侧的 SourceHealth / 注册表 def 都满足) */
export interface ResolvableSource {
  /** 源 key(计数归桶用) */
  key: string;
  vendor: string;
  target: "model" | "plan";
  /** 厂商归一键(PROVIDER_SEEDS 空间;空串视为无,走 vendor 兜底) */
  providerKey: string;
}

/** 解析用行形状(调用方从 model_pricing / coding_plan 查出后裁字段) */
export interface ResolvableRow {
  vendor: string;
  /** 产出面;缺省按模型表(review/list 工具只碰模型表,同旧口径) */
  target?: "model" | "plan";
  /** 行的厂商归一键(provider 字典 join;null=未归一,走 vendor 兜底) */
  providerKey?: string | null;
  /** 行的产出源规范键(source_key;采集落库时写入)——有则权威定位,不走推断 */
  sourceKey?: string | null;
}

const rowTarget = (r: ResolvableRow): "model" | "plan" => r.target ?? "model";

const nonEmpty = (v: string | null | undefined): v is string =>
  v !== null && v !== undefined && v !== "";

/**
 * 构建行→源解析器(纯函数,单测锚)。
 * 解析顺序:
 * 1. **sourceKey 精确命中**(行上 provenance,权威;有值但源已不在册 → undefined,不猜兄弟源)
 * 2. providerKey + 产出面(仅唯一命中;同键多源=歧义 → undefined,fail-closed)
 * 3. vendor + 产出面(仅唯一命中;歧义 → undefined)
 * 全 miss → undefined(调用方如实处理:闸门拒、计数不计、下架圈不到)。
 */
export function buildPricingSourceResolver<S extends ResolvableSource>(
  sources: readonly S[],
): (row: ResolvableRow) => S | undefined {
  // 键→源槽位;撞键置 null(歧义哨兵),绝不静默让后写入者覆盖
  type Slot = S | null;
  const byKey = new Map<string, Slot>();
  const byProvider = new Map<string, Slot>();
  const byVendor = new Map<string, Slot>();
  const put = (map: Map<string, Slot>, key: string, s: S): void => {
    map.set(key, map.has(key) ? null : s);
  };
  for (const s of sources) {
    put(byKey, s.key, s);
    if (s.providerKey !== "") put(byProvider, `${s.providerKey}|${s.target}`, s);
    put(byVendor, `${s.vendor}|${s.target}`, s);
  }
  return (row) => {
    const target = rowTarget(row);
    if (nonEmpty(row.sourceKey)) {
      return byKey.get(row.sourceKey) ?? undefined;
    }
    if (nonEmpty(row.providerKey)) {
      const hit = byProvider.get(`${row.providerKey}|${target}`);
      if (hit === null) return undefined;
      if (hit !== undefined) return hit;
    }
    return byVendor.get(`${row.vendor}|${target}`) ?? undefined;
  };
}
