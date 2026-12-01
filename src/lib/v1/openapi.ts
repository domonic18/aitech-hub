/**
 * /api/v1 数据面的 OpenAPI 3.1 文档(GEO 第 4 周批,plan §5.2/§5.3):
 * `GET /api/v1/openapi.json` 直出本函数产物——agent 侧拿它生成客户端/校验响应。
 *
 * 纯函数(站点绝对地址入参,不引 env):单测可断言结构不触环境变量。
 * 字段契约的真实出处是 `./serialize`(类型)与本文件(描述)——改字段两处同批改。
 */

/** 单条牌价记录的 schema(与 V1PricingItem 字段一一对齐;必填=非 null 出参) */
function pricingItemSchema(): Record<string, unknown> {
  return {
    type: "object",
    required: [
      "model_key",
      "slug",
      "display_name",
      "provider_name",
      "vendor",
      "modality",
      "price_unit",
      "unit_label",
      "currency",
      "price_basis",
      "is_entry_price",
      "basis_is_floor",
      "tiers",
      "is_free",
      "data_as_of",
      "source_url",
      "license",
      "citation",
      "page_url",
    ],
    properties: {
      model_key: { type: "string", description: "渠道原始模型键" },
      slug: { type: "string", description: "模型页 slug(字典键优先;与 model_key 可能不同)" },
      display_name: { type: "string", description: "展示名(与页面同推导)" },
      provider_key: { type: ["string", "null"], description: "厂商规范键;未归一为 null" },
      provider_name: { type: "string", description: "厂商展示名(聚合源为渠道原文名)" },
      provider_kind: {
        type: ["string", "null"],
        enum: ["official", "aggregator", null],
        description: "official 一手厂商 | aggregator 聚合平台挂牌价;null=未归一",
      },
      vendor: { type: "string", description: "渠道原始商名" },
      modality: {
        type: "string",
        description: "生效模态(text/image/video/audio/embedding/rerank…)",
      },
      price_unit: { type: "string", description: "计价单位(per_1m_tokens/per_image/per_second…)" },
      unit_label: { type: "string", description: "中文可读单位(元/百万 tokens、元/秒…)" },
      currency: { type: "string", description: "币种原币直出不折算(CNY/USD)" },
      entry_price: {
        type: ["number", "null"],
        description: "基准档价(token 行=输入价;其余=生成价)",
      },
      input_price: { type: ["number", "null"], description: "输入价(每百万 tokens;仅 token 系)" },
      output_price: { type: ["number", "null"], description: "输出价/生成价" },
      price_basis: {
        type: "string",
        description: "计价口径人话句(与页面事实卡一字不差,AI 可原样引用)",
      },
      is_entry_price: {
        type: "boolean",
        const: true,
        description: "恒 true:行价是基准档价,不是全档最低价的宣称",
      },
      basis_is_floor: {
        type: "boolean",
        description: "基准档是否恰为全档最低价——说「最低价」对不对就看它",
      },
      tiers: { type: "array", items: { $ref: "#/components/schemas/Tier" } },
      credit_rate: {
        type: ["object", "null"],
        properties: { cny_per_credit: { type: "number", description: "元/积分" } },
        description: "积分计价折算;null=非积分计价",
      },
      credit_text: { type: ["string", "null"], description: "积分口径人话;null=非积分计价" },
      free_tier: { type: ["string", "null"], description: "免费额度原文;null=无" },
      is_free: { type: "boolean", description: "完全免费(所有档位价均为 0)" },
      context_window: { type: ["string", "null"], description: "上下文长度(展示原文;null=未公布)" },
      data_as_of: { type: "string", format: "date", description: "数据核对日(YYYY-MM-DD)" },
      source_url: { type: "string", description: "来源页地址(可核验)" },
      source_crawled_at: {
        type: ["string", "null"],
        format: "date-time",
        description: "行最后一次采集写入;null=未知",
      },
      license: { type: "string", const: "CC BY 4.0" },
      citation: {
        type: "string",
        description: "逐字可抄引用串(与模型页一致,带 ?c=ai 回链);引用本数据请原样粘贴",
      },
      page_url: { type: "string", format: "uri", description: "维度页绝对地址" },
    },
  };
}

/** OpenAPI 3.1 文档(siteUrl 不带尾斜杠) */
export function buildV1OpenApi(siteUrl: string): Record<string, unknown> {
  return {
    openapi: "3.1.0",
    info: {
      title: "一起AI 数据 API",
      version: "1.0.0",
      summary: "中国 AI 牌价与智能指数的机器可读数据面",
      description: [
        "面向 agent / 数据集成方的公开只读数据面(中国 AI 模型牌价 + AI 智能指数)。",
        "",
        "**配额**:匿名 5000 请求/日(按 IP+UA 指纹计,不落明文 IP);超出返回 429 + Retry-After。",
        "响应带 ETag,携带 If-None-Match 数据未变时返回 304——缓存友好,请配合使用。",
        "**许可**:全部数据 CC BY 4.0;每条牌价记录带逐字可抄的 `citation` 字段",
        "(与页面事实卡一字不差),引用请原样粘贴并保留回链。",
        "**口径**:牌价行价是**基准档价**(基准能力 × 最低分辨率档),不是全档最低价——",
        "判定「最低价」说法是否成立看 `basis_is_floor`。token 系计价一律每百万 tokens。",
        "",
        "文档:`GET /api/v1/openapi.json`;条款:`https://creativecommons.org/licenses/by/4.0/`",
      ].join("\n"),
      license: { name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
    },
    servers: [{ url: siteUrl }],
    tags: [
      { name: "pricing", description: "模型牌价(基准档价 + 完整档位)" },
      { name: "index", description: "AI 智能指数(日序列 + 逐模型 ECI)" },
      { name: "meta", description: "数据截至日与许可" },
    ],
    paths: {
      "/api/v1/pricing/models": {
        get: {
          tags: ["pricing"],
          operationId: "listPricingModels",
          summary: "牌价列表(筛选 + 游标翻页)",
          description:
            "全量 enabled 行(每家渠道一条记录,同型号跨厂商多条)。筛选在服务端内存做;" +
            "稳定排序 slug 升序 + keyset 游标(`next_cursor` 为空即到底)。" +
            "`updated_since` 做增量拉取(行最后一次采集写入时间;无法判定时间的行不返回)。",
          parameters: [
            {
              name: "provider",
              in: "query",
              schema: { type: "string" },
              description: "厂商规范键精确匹配(如 kling/bailian);空=不过滤",
            },
            {
              name: "modality",
              in: "query",
              schema: { type: "string" },
              description: "生效模态精确匹配;空=不过滤",
            },
            {
              name: "unit",
              in: "query",
              schema: { type: "string" },
              description: "计价单位精确匹配(如 per_1m_tokens);空=不过滤",
            },
            {
              name: "cursor",
              in: "query",
              schema: { type: "string" },
              description: "翻页游标(上一页响应的 next_cursor)",
            },
            {
              name: "updated_since",
              in: "query",
              schema: { type: "string", format: "date-time" },
              description: "增量:只返回该时刻后有采集写入的行(YYYY-MM-DD 或 ISO 8601)",
            },
          ],
          responses: {
            "200": {
              description: "牌价记录列表",
              headers: rateLimitHeaders(),
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["total", "count", "items"],
                    properties: {
                      total: { type: "integer", description: "筛选后总行数(跨页)" },
                      count: { type: "integer", description: "本页行数(≤100)" },
                      next_cursor: {
                        type: ["string", "null"],
                        description: "下一页游标;null=已到底",
                      },
                      items: { type: "array", items: { $ref: "#/components/schemas/PricingItem" } },
                    },
                  },
                },
              },
            },
            ...commonErrors(),
          },
        },
      },
      "/api/v1/pricing/models/{slug}": {
        get: {
          tags: ["pricing"],
          operationId: "getPricingModel",
          summary: "单模型全量(主报价 + 各渠道报价)",
          description:
            "一个模型页的全部渠道报价:主报价(一手价优先,与页面事实卡同规则)+ 其余渠道。" +
            "slug 是模型页地址键(字典键优先;原始 model_key 归一后相等也可命中);未知 slug → 404。",
          parameters: [
            {
              name: "slug",
              in: "path",
              required: true,
              schema: { type: "string" },
              description: "模型页 slug",
            },
          ],
          responses: {
            "200": {
              description: "主报价与全部渠道报价",
              headers: rateLimitHeaders(),
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["model", "quotes"],
                    properties: {
                      model: { $ref: "#/components/schemas/PricingItem" },
                      quotes: {
                        type: "array",
                        items: { $ref: "#/components/schemas/PricingItem" },
                      },
                    },
                  },
                },
              },
            },
            ...commonErrors(),
          },
        },
      },
      "/api/v1/index/daily": {
        get: {
          tags: ["index"],
          operationId: "getIndexDaily",
          summary: "AI 智能指数日序列 + 逐模型 ECI",
          description:
            "每日智能指数(能力基线 ECI 前沿 + 事件冲击加成)与逐模型 ECI 当前快照。" +
            "窗口两端可只给一端;from > to 返回空序列(不报错)。",
          parameters: [
            {
              name: "from",
              in: "query",
              schema: { type: "string", format: "date" },
              description: "起始日(YYYY-MM-DD,含)",
            },
            {
              name: "to",
              in: "query",
              schema: { type: "string", format: "date" },
              description: "结束日(YYYY-MM-DD,含)",
            },
          ],
          responses: {
            "200": {
              description: "日序列与逐模型 ECI",
              headers: rateLimitHeaders(),
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["series", "models"],
                    properties: {
                      series: { type: "array", items: { $ref: "#/components/schemas/IndexPoint" } },
                      models: { type: "array", items: { $ref: "#/components/schemas/EciModel" } },
                    },
                  },
                },
              },
            },
            ...commonErrors(),
          },
        },
      },
      "/api/v1/meta": {
        get: {
          tags: ["meta"],
          operationId: "getMeta",
          summary: "数据截至日 / 许可 / 配额",
          description: "各数据域的截至日(pricing/index/eci)与版本串——同步调度与增量拉取的锚点。",
          responses: {
            "200": {
              description: "元信息",
              headers: rateLimitHeaders(),
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["version", "license", "quota"],
                    properties: {
                      version: {
                        type: "string",
                        description: "数据版本串(pricing:index: 两域截至日合串)",
                      },
                      pricing_as_of: {
                        type: ["string", "null"],
                        format: "date",
                        description: "牌价数据截至日",
                      },
                      index_as_of: {
                        type: ["string", "null"],
                        format: "date",
                        description: "指数日序列截至日",
                      },
                      eci_as_of: {
                        type: ["string", "null"],
                        format: "date",
                        description: "逐模型 ECI 截至",
                      },
                      license: { type: "string", const: "CC BY 4.0" },
                      quota: { type: "integer", const: 5000, description: "匿名日配额(req/day)" },
                    },
                  },
                },
              },
            },
            ...commonErrors(),
          },
        },
      },
    },
    components: {
      schemas: {
        PricingItem: pricingItemSchema(),
        Tier: {
          type: "object",
          required: ["label", "unit_label", "currency"],
          properties: {
            label: { type: "string", description: "档位名" },
            price: { type: ["number", "null"], description: "档位价(token 行=输入价,其余=生成价)" },
            unit_label: { type: "string" },
            currency: { type: "string" },
            input_price: { type: ["number", "null"] },
            output_price: { type: ["number", "null"] },
            cache_price: { type: ["number", "null"], description: "缓存命中价(仅文本模型)" },
            params: {
              type: ["object", "null"],
              properties: {
                resolution: { type: ["string", "null"], description: "分辨率(如 1080P)" },
                has_audio: { type: ["boolean", "null"] },
                duration_sec: { type: ["integer", "null"] },
                fps: { type: ["integer", "null"] },
              },
              description: "档位参数;null=无参数档",
            },
          },
        },
        IndexPoint: {
          type: "object",
          required: ["date", "velocity", "acceleration", "intelligence_index", "event_count"],
          properties: {
            date: { type: "string", format: "date" },
            capability: {
              type: ["number", "null"],
              description: "能力基线(ECI 前沿);无数据为 null",
            },
            velocity: { type: "number", description: "发展速度分" },
            acceleration: { type: "number", description: "加速度分" },
            intelligence_index: { type: "number", description: "AI 智能指数(0-100)" },
            event_count: { type: "integer", description: "当日计入事件数" },
          },
        },
        EciModel: {
          type: "object",
          required: ["model", "display_name", "eci", "eci_date"],
          properties: {
            model: { type: "string", description: "上游 Epoch 模型标识" },
            display_name: { type: "string" },
            organization: { type: ["string", "null"] },
            country: { type: ["string", "null"] },
            accessibility_group: { type: ["string", "null"], description: "开放可及分组" },
            eci: { type: "number", description: "ECI(0-1000)" },
            ci_low: { type: ["number", "null"] },
            ci_high: { type: ["number", "null"] },
            eci_date: { type: "string", format: "date", description: "模型发布日" },
          },
        },
        Error: {
          type: "object",
          required: ["error", "message"],
          properties: {
            error: { type: "string", enum: ["not_found", "quota_exceeded"] },
            message: { type: "string" },
          },
        },
      },
    },
  };
}

function rateLimitHeaders(): Record<string, unknown> {
  return {
    "X-RateLimit-Limit": { schema: { type: "integer" }, description: "日配额上限(5000)" },
    "X-RateLimit-Remaining": { schema: { type: "integer" }, description: "今日剩余配额" },
    ETag: { schema: { type: "string" }, description: "响应体强 ETag;配 If-None-Match 未变回 304" },
    "Cache-Control": { schema: { type: "string" }, description: "public, max-age=300" },
  };
}

function commonErrors(): Record<string, unknown> {
  return {
    "304": {
      description: "If-None-Match 命中(数据未变)",
      headers: { ETag: { schema: { type: "string" } } },
    },
    "404": {
      description: "实体不存在",
      content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
    },
    "429": {
      description: "日配额用尽(Retry-After 到下一个 UTC 零点)",
      headers: { "Retry-After": { schema: { type: "integer" } } },
      content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
    },
  };
}
