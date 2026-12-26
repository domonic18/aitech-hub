# aitech-hub - Claude Code AI 上下文文件

## 1. 项目概览

- **愿景**:一起AI(17aitech.com)AI 信息 Hub(连接用户与快速变化的 AI 信息:资讯/教程/示例项目;
  站长原创文章为核心渠道之一),替换旧 WordPress;SEO 是生命线
- **架构**:Next.js 15 全栈单体(App Router RSC/ISR + Route Handlers)+ Prisma/PostgreSQL
  + Redis/BullMQ worker;公开品牌与域名沿用 17aitech
- **关键约束**:文章 URL 终态 `/post/<id>-<slug>`(id 锚定,2026-10 迁移,旧中文链 301/410 承接);
  手机号短信验证码登录已上线(2026-10 M65,阿里云 PNVS 替代原三期方案;296 老用户中 243 个有手机号可直登,
  admin 账号禁用短信登录);
  公众号私信问答(2026-11 M66,认证订阅号**无客服消息权限**,只走 5 秒被动回复:关键词直连 /
  站内检索+LLM ≤4.2s / 超时「继续」回捞,无站内命中不生成;飞书站务通知凭据只入库、不入 env/代码);
  站内搜索是**注册式多域内核**(2026-12-25,现含资讯/教程/项目/牌价四域,落点 `src/lib/search/search-source.ts`):
  新增站内资源 = `src/lib/search/sources/` 新增源文件 + `sources/index.ts` 的 `SEARCH_SOURCES` 登记,
  内核与消费方不硬编码域清单;同文件内可选声明 `embedSource`（对账/清洗 SQL + 取文,登记到
  `EMBED_SOURCES` 自动进向量对账）与 `semantic`（向量补召）;
  字段展示名走 `SearchField.label`(检索词命中展示名即退化为「字段有值」,如 `freeTier`⇄`FREE_TIER_LABEL`),
  **禁止维护同义词词表**;牌价域口径摘要走 `pricing/facts.ts`(一字不差红线);
  外部 agent 能力面(2026-11 M72,MCP 25 只:只读 9 + 文章面 9 + 贴图面 7;2026-11-19 M75 增至 29 只,
  增**运维面 4 只**:get_health_snapshot / get_health_failures / trigger_recovery /
  review_model_pricing;M76 增至 30 只,增 offline_pricing_source;2026-11-24 M79 增至 31 只,
  增 list_model_pricing——牌价行巡查只读读侧,给运营助手「巡查牌位→圈待审行→
  review_model_pricing 分批上架/下架」的自动化闭环补上眼睛;2026-12-01 增至 32 只,
  增 list_plan_pricing(套餐表行级只读,list_model_pricing 的套餐表对偶,#347 附带诉求);
  2026-12-26 增至 33 只,增 delete_pricing_rows——牌价行删除(模型+套餐两表,清理过期/
  已下线源留下的陈旧数据))——站内 agent 只读六件
  (创作职责整体外移线下 Claude Code;创作中心/专题台账/写作技能后台三块已下线)——三条红线:
  **文生图不上线**(图由本地 agent 生成后经 /api/media/ 上传,再走 create_pin)、**PAT 不碰创作域**
  (create_pin 不带 topicId,外部产出停在贴图 + 公众号草稿箱)、**不开批量同步**(单篇工具已覆盖);
  M75 增一条运维面红线:**运维动作面刻意最小**——只给「入队型重采」「牌价上架/下架」
  「牌价行删除」三类;删除牌价行是 2026-12-26 开的窄口:只删牌价行(模型+套餐两表)、
  须 confirm+reason+逐条给 ids(≤50)、人工定稿行跳过并回报,源仍在册的下轮采集会重新落库;
  仍不开放停用源/重跑任务等其他不可逆动作;牌价**上架**须 confirm+reason+逐条给 ids,
  带「待复核」标或源不健康的行被闸门拒(**下架为止损,不受这两道闸**);巡查 agent 建议单独签一枚
  PAT(可独立吊销);周报由 agent 侧发飞书,站内不开放代发消息工具;
  M76 增一条:**牌价按源批量下架**(offline_pricing_source)只下架不上架,该不该下架由 agent 侧判断
  (MCP 只执行,源完全健康时拒);**人工定稿行两条下架路径与删除路径都不动**;牌价源↔行统一走
  **source-resolve(行上 `source_key` provenance 精确优先,存量未落 provenance 的行按 providerKey
  + 产出面、vendor 推断兜底且撞键 fail-closed)**——采集落库时写入 `source_key`=注册表 `def.key`;
  #358 系统修:可灵视频/图片共用 providerKey+产出面,读侧推断撞键 last-wins 致 13 行全归图片源、
  视频源显示 0 行;同厂商的模型源与套餐源靠产出面分开(不串),同产出面兄弟源靠 provenance 分开;
  新增数据源在 source-registry 登记即自动对齐(落库自动写 provenance,健康计数/终审闸门/按源下架/
  MCP 读侧单一出处);健康巡查通用不变量:**采集成功解析出 N 行却归属 0 行 → `rows_unattributed`
  critical 告警**(不静默);
  M77 增一条牌价口径红线:**行价是基准价,不是最便宜那档**——文生图/文生视频的价格随分辨率
  分档,行价取**最低分辨率档**(入口价),并在 note 与前台注明「对应分辨率」;分辨率档位本身
  落 model_pricing_tier 档位表(前台可展开各档价);后台批量动作只给上架/下架/**删除**
  (删除不可逆,人工定稿行跳过并回报,源仍在采集的行下轮会以「待审」重新落库);
  2026-11-27 增一条牌价口径红线:**火山视频按官方折合价落 per_second**——方舟视频表
  给「视频单价(元/个)」与「折合价格(元/秒)」两栏,行价取**折合价**(与百炼/百度按秒价
  同口径,可比价可算场景成本),按片价只进 note 不进行价(同型号随时长变动,一个数说不清);
  2026-11-27 增一条牌价口径红线:**积分报价的源按官方积分单价折算成元**——可灵
  (视频 1 元/积分、图片 0.025 元/积分,取自伴生页 `/dev/pricing` 官方口径,取不到才回落
  同口径常量并记日志)与 Vidu(1 积分 = 0.03125 元,取自牌价页积分单价表);行价取
  **基准能力 × 最低分辨率档**(可灵视频「无输入视频/无声」、可灵图片「文生图」、Vidu「文生」),
  其余能力档全落档位表;HDR 加价行、功能行(数字人/对口型/扩图…)、递进价与按片价
  **不收**——它们不是模型价,宁可少收不可错收;
  2026-11-27 增一条指数口径红线:**AI 智能指数能力层(ECI)由 worker 每日自动同步,不再手工更新**
  ——上游 Epoch ECI CSV → 校验闸门(只拒跌不拒涨:行数/eci 越界/日期越界/模型数或前沿 ECI
  跌幅过大即拒收,保留旧数据)→ 全量 upsert `ai_index_eci_model` + 落台账 `ai_index_eci_sync`;
  真相源是库(仓库里的 epoch-data.ts 只作冷启动种子,新环境 boot 播种一次);滞后/拒收/连败
  经 MCP 健康域 `aiindex` 与前台滞后标记暴露——**数据脏了就修上游或修闸门,不许手工改数**;
  同域事件判分走 Jev(`score` 型问答的 `criteria` 是档位数组、应答 `score` 是档位下标不是百分制,
  形状错了会整批静默退化成规则兜底,见 arch/03 §2.4);
  2026-11-30 增一条 GEO 口径红线:**对外的牌价措辞只有一处真相源**——事实卡、引用串
  (citation)、API 字段三处必须**一字不差**,故三者同源于 `src/lib/pricing/facts.ts`
  (`buildQuoteFacts` 出 `basisText`/`creditText`,`buildCitation` 出逐字可抄的整句),
  **不许各写各的**;引用串带 `?c=ai` 回链标记(被引即带得回访问);**口径句不许说成
  「起价/最低价」**——行价是**基准档价(基准能力 × 最低分辨率)**,认不出基准档就降级到
  通用口径句,宁可泛一点不可说错(note 记的基准档价 ≠ 行价即判口径已漂,一律降级);
  模型页/厂商页(`/pricing/model/[slug]`、`/pricing/provider/[slug]`)的 JSON-LD 用
  **Product + 各家 Offer**、厂商页用 **Organization**——与 `/pricing/` 的 ItemList 口径
  不同(那里冒充卖方有作弊信号,这里 Offer 的 seller 真的是该厂商);**薄页不进 sitemap**
  (只有「完整档位 / 多家比价 / 降价史」这类独占数据表的页面才算实质页,防 doorway page);
  2026-11-30 增一条 GEO 观测口径红线:**agent 取数台账与引用抽样是 GEO 的两块观测面,口径不许漂**——
  agent 取数只记**维度页 × 命名爬虫**(`stats_agent_daily`;长尾 agent 与真人不可分,宁缺勿滥,
  把真人记成 agent 会污染扩源信号);**slug 拼错也留痕**(status_class=not_found 是扩源 backlog
  的唯一来源;有/无按页面读侧同一字典判定,DB 故障记 error 绝不冒充 not_found);引用抽样判定锚
  **现算**(取当天牌价事实,不写死期望值,数据改了锚跟着改);**未被引或无判定锚时 correct 留 null**
  (比价题拿「没说我们的价」判错会把护栏打爆);**口径错引单独盯**——基准档不是全档最低价时
  答案说「起价/最低价」即错引(行价红线在观测侧的对偶);抽样结果走后台「引用抽样」页录入
  (admin 会话守卫,PAT 不进),周报经 worker `geo-weekly-report`(周一 08:23)推飞书卡片,
  错引率护栏 5%,超了先修口径冗余再加曝光;
  2026-12-01 增一条公开引用档案页口径红线:**/cite/ 只放正面证据**——被引证据只收
  「被引(cited=1)且说对(correct=1)」的样本,错引率与未被引样本只在后台与周报,
  公开面不给自己埋负面素材;agent 取数统计只计命名爬虫(unknown-agent 不进公开面);
  引用示例**现算不写死**(getV1Model 的 citation,口径唯一真相源 facts.ts);
  2026-12-01 增一条 GEO 数据面口径红线:**/api/v1 是给 agent 的公开只读数据面,对外契约不用内部包络**——
  直出 JSON + 标准 HTTP 状态码(200/304/404/429);**口径三处一字不差的红线延伸到 API**
  (price_basis/citation 与事实卡同源 `facts.ts`,display_name 与页面同推导);
  匿名日配额 5000(按 IP+UA 指纹计,不落明文 IP;Redis 抖动放行——护栏非计费),
  ETag/304 省算力;**命名爬虫打数据面也入 stats_agent_daily**(pricing_api/index_api 面,
  未知 slug 记 not_found 仍是扩源信号);robots 放开 /api/v1/,llms.txt 公告数据 API 与全部实质维度页
  (薄页不进目录,sitemap 口径不变);
  2026-12-01 增一条 GEO 公开 MCP 红线:**/mcp 是给 agent 的公开数据 MCP 端点,与 PAT 门禁的
  /api/mcp 完全独立**——匿名免鉴权、只读三只工具(get_model_pricing / compare_model_pricing /
  get_index_daily),写面绝不开放;取数全走 v1 同一读侧(citation/口径句与事实卡一字不差);
  tools/call 匿名日配额 1000(v1:mcp-quota 池,与数据面 5000 分池;握手不计配额;
  Redis 抖动放行),**/mcp 上全是 agent**(POST-only 机器端点)——每次工具调用记
  stats_agent_daily(牌价工具记 pricing_mcp 面、指数工具记 index_api 面;命名爬虫用 bots.ts
  稳定名,其余取 UA 产品 token,提不出记 unknown-agent;未知 slug 记 not_found 仍是扩源信号);
  llms.txt 公告端点与工具;
  154 篇原创文章及其引用图片全量迁移;3314 篇爬虫资讯弃用(301 承接)

## 2. 项目结构

**⚠️ 执行任何任务前,先读本文件;涉及哪一层,再读 docs/ 对应 arch 文档(按需,勿全量加载)。**

- `src/app/(site|user|admin)/` 页面(用户中心落 `(site)/account` 共享站点壳,不开 `(user)` 组;悬浮 AI 助手挂 `(site)/layout` 全站);`src/app/api/` Route Handlers(admin API 按惯例落顶层域目录如 `/api/users`、`/api/feedback`,无 `/api/admin/` 命名空间);`src/lib/` 业务库(按 domain 分包)
- `prisma/` schema 唯一真相源;`worker/` BullMQ 异步任务;`scripts/` 分 ops/(长期运维,npm 绑定)与 oneoff/(一次性订正/清洗,应用后删除、git 历史存档),脚本 docblock 带 @status;`services/douyin-gateway/` 数据网关(抖音采集+小红书发布,Python sidecar,独立镜像,契约 arch/05 §4.4);`services/card-renderer/` 卡片渲染 sidecar(HTML→PNG,Node+chromium,契约 arch/05 §4.6)
- `workspace/` 宿主机持久化数据(pg/redis 数据、迁移媒体、ssl 证书、backups),gitignore 不入库;
  测试环境(CI deploy-staging)与本目录同处一个仓库工作副本,靠独立 compose project
  (`aitech-hub-staging`)+ 独立 env 文件(`.env.staging`)+ 独立数据目录(`workspace-staging/`)与开发态隔离
- 文档:requirement/(需求基准)arch/(终态方案)standard/(稳定规范)research/(调研评估);**过程性文档(迭代计划/评审稿/一次性梳理)不入库**——plan/ 目录已 gitignore(历史在 git 归档),迭代状态留本地工作文档

| 主题                          | 文档                             |
| ----------------------------- | -------------------------------- |
| 数据源/采集/AI Agent          | docs/arch/01、02、04             |
| 表结构/迁移纪律               | docs/arch/03-data-model          |
| 服务分层/异步任务/接口清单    | docs/arch/05-services            |
| 目录与规范细节                | docs/arch/06-project-structure   |
| 文章 URL 终态(/post/id-slug) | docs/arch/07-frontend §2         |
| 媒体/视频/清洗                | docs/arch/08-media               |
| 公众号分发(微信草稿箱同步)   | docs/arch/05 §4.1 + arch/03 §2.4 |
| 搜索/AI 答案卡/Drawer 会话 Agent | docs/arch/04 §3(检索/答案卡/K2.5) |
| UI 原型(M4/M5 开发依据)      | docs/prototypes/index.html       |
| 原型设计规范(令牌/图标/组件) | docs/prototypes/DESIGN-SPEC.md   |
| 后台 UI/IA 设计板(Ardot 定稿) | 文件 739246438907714(F1-F27;创作域已落码,余域待立项) |
| 测试规范                      | docs/standard/01-testing         |
| 数据库命名规范(表/列/索引)   | docs/standard/03-db-naming       |
| CICD/分支模型/部署            | docs/standard/02-cicd-deployment |
| 创作闭环验收剧本(瘦身每批必跑)| docs/standard/04-creative-loop-acceptance |

## 3. 通用编码规范与 AI 指令

- 你最重要的工作是管理自己的上下文。规划变更前,务必先阅读相关文件。
- KISS、YAGNI、DRY;文件 ≤350 行(页面只留编排,拆片子组件入 `src/components/` 对应域目录,见 arch/06 §2);Server Component 默认,请求内禁秒级任务(进 BullMQ)。
- 未经用户批准不要提交到 git。不要主动创建 *.md/README。
- 分支:开发主线为 `develop`;新功能建 `feature/<topic>` 分支 PR 合回 develop;`main` 禁直推(只经 develop→main PR 发布)。
- 永远不要模拟、不要占位符、不要省略代码;对想法的好坏坦率诚实。
- 安全:外部输入边界校验(Zod);密钥仅 env;日志记事件不记敏感值;Origin 校验 mutation。
- slug 红线:文章详情以 BigInt id 解析(`/post/<id>-<slug>`,构造/解析唯一出口 `src/lib/content/post-path.ts`,
  非 canonical 段一律 308 归一);项目详情以冻结 slug 解析(`/projects/<slug>/`,构造唯一出口
  `src/lib/github/project-path.ts`,无 id 锚点错 slug 直接 404 不归一);分类/标签/legacy 仍经
  `src/lib/slug.ts#normalizeSlug`,禁止直接用 params 查库。
- 采集鲁棒性红线(2026-12-22 L0–L4,详见 docs/arch/01 §4.1):失败先分类
  (`src/lib/collect/crawl-errors.ts` 五类)——**parse-drift 永不重试**,只有瞬态类轮内
  重试 1 次(`src/lib/net/fetch-with-retry.ts`);vendor 源走多通道发现链,首选 0 条而
  兜底命中=降级成功不计源失败,全链失败才抛;**列表锚点正则禁止锚死尾斜杠与 locale
  前缀**(kimi `/blog/`→`/en/blog/` 改版教训,#359)。
- 数据库:schema 只经 prisma/migrations 变更(forward-only);跑 `npx prisma migrate deploy`;
  禁止改已应用迁移;禁止 create_all 式建表。
- 发布:部署唯一入口 `scripts/deploy.sh --env <staging|prod> --tag <branch>-<sha>`(CI 与人工同一条
  路径:迁移先行 → 换容器 → 健康检查 → 失败自动回滚);镜像 tag 钉在对应环境的 env 文件
  (staging `.env.staging` / prod `.env`)的 `APP_IMAGE`/`GATEWAY_IMAGE`/`CARD_RENDERER_IMAGE`;
  生产发布须走 `environment: production` 人工审批;CI 不往工作副本写文件(只落 `.deploy-commit`),
  compose 与脚本取工作副本版本、应用代码取 CI 镜像。CI 流水线与迁移守卫口径见
  docs/standard/02-cicd-deployment §1。
- 数据库命名红线:新建/改动表与索引必须遵守 `docs/standard/03-db-naming`(表名带域前缀;
  `@unique`/`@@unique`/`@@index` 必带 `map`,禁裸写法;FK 列必配索引);存量例外见该文 §7,
  只登记不回改。
- 端口:本地 web:3000 / pg:5434 / redis:6380;测试环境栈 web:3001(容器内同一套 compose)。

## 4. 任务完成后协议

1. `npm run typecheck && npm run lint && npm run test:unit`(一键 `make check`)
2. schema 有变更:`npx prisma migrate dev --create-only` 评审 SQL;验证从零重放
3. 行为变更同步 CLAUDE.md / docs 对应章节
4. 提交遵循 §3 分支纪律:功能走 feature 分支 PR 合 develop;合并前 CI 绿

# 重要指令提醒

按要求做;不多不少。
