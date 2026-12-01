/**
 * GEO 内容面构造(requirement §3.2 智能体可见性):
 *  - buildLlmsIndex:站点结构的 AI 目录(llms.txt,标题 + 链接 + 一句话摘要,分节同 sitemap);
 *    2026-11-29 批:补「机器面(Markdown 直出)」与「结构化数据(JSON-LD)」两段——
 *    agent 需知道原文怎么取(两种 .md 形态)、哪些页带机器可读结构;
 *    并修正牌价币种口径(实为人民币计价,旧文案误写「USD 原币直出」,会误导取数)。
 *  - buildLlmsFullParts:全量文章 Markdown 拼合,按字符上限分页(llms-full-N.txt,arch/07-frontend §3)。
 * 纯构造,Route Handler(ISR 1h)调用;md 来源:content_md 优先,旧文由清洗后 HTML 转换。
 */
import { getSiteTitle } from "@/lib/config/site-config";
import { htmlToMarkdown } from "@/lib/content/html-to-md";
import { excerptOf } from "@/lib/content/format";
import { listAllPostsForSeo } from "@/lib/content/posts";
import { listCategories, listTagsWithCount } from "@/lib/content/taxonomy";
import { postPath } from "@/lib/content/post-path";
import { listShowcaseRepos } from "@/lib/github/public";
import { projectPath } from "@/lib/github/project-path";
import { formatCnDate } from "@/lib/datetime";
import { gateNoticeMd, gateNoticeText, previewMarkdown } from "@/lib/pay/preview";
import { listModelPageSlugs, listProviderPageSlugs } from "@/lib/pricing/model-page-read";
import { modelPagePath, providerPagePath } from "@/lib/pricing/paths";
import { PILOT_MODEL_PAGES, PILOT_PROVIDER_PAGES } from "@/lib/pricing/pilot";
import { absoluteUrl, siteHost } from "@/lib/seo/site";
import { AUTHOR_NAME } from "@/lib/site-meta";

const PART_MAX_CHARS = 400_000;

/**
 * 维度页目录行(第 4 周批:从 4 个试点铺开到全部实质页)。
 * 试点条目的手写标签/摘要保留(pilot.ts 仍是文案层),其余 slug 用机械标签——
 * 目录只公告「有哪些页」,不重复页面事实(摘要在页内与 API)。
 */
function dimensionPageLines(
  modelSlugs: readonly string[],
  providerSlugs: readonly string[],
): string[] {
  const modelPilots = new Map(PILOT_MODEL_PAGES.map((p) => [p.slug, p]));
  const providerPilots = new Map(PILOT_PROVIDER_PAGES.map((p) => [p.slug, p]));
  return [
    ...modelSlugs.map((slug) => {
      const pilot = modelPilots.get(slug);
      return pilot === undefined
        ? `- [${slug} API 牌价](${absoluteUrl(modelPagePath(slug))}):基准价、完整档位表与降价史`
        : `- [${pilot.label} API 牌价](${absoluteUrl(modelPagePath(pilot.slug))}):${pilot.summary}`;
    }),
    ...providerSlugs.map((slug) => {
      const pilot = providerPilots.get(slug);
      return pilot === undefined
        ? `- [${slug} 牌价收录](${absoluteUrl(providerPagePath(slug))}):该厂商全部型号与降价史`
        : `- [${pilot.label} 牌价收录](${absoluteUrl(providerPagePath(pilot.slug))}):${pilot.summary}`;
    }),
  ];
}

interface SeoPost {
  id: bigint;
  slug: string | null;
  title: string;
  excerpt: string | null;
  seoDescription: string | null;
  contentMd: string | null;
  contentHtml: string | null;
  isPurchasable: boolean;
  isLoginRequired: boolean;
  publishedAt: Date | null;
}

/** 门禁档:付费 > 登录可见(互斥,应用层校验;双 true 按付费从严) */
function gateOf(p: Pick<SeoPost, "isPurchasable" | "isLoginRequired">): "paid" | "login" | null {
  return p.isPurchasable ? "paid" : p.isLoginRequired ? "login" : null;
}

function postMarkdown(p: SeoPost): string {
  const gate = gateOf(p);
  const source = p.contentMd ?? (p.contentHtml ? htmlToMarkdown(p.contentHtml) : "");
  // 门禁文只发同一份服务端预览(与 ISR 页/.md 直出口径一致,无 cloaking),
  // 全文永不进 GEO 分发面(2026-10-09 验收反馈问题2)
  const body = gate
    ? `${previewMarkdown(source)}\n\n${gateNoticeMd(gate, absoluteUrl(postPath(p.id, p.slug)))}`
    : source;
  const meta = [
    `URL: ${absoluteUrl(postPath(p.id, p.slug))}`,
    p.publishedAt ? `发布: ${formatCnDate(p.publishedAt)}` : null,
  ]
    .filter(Boolean)
    .join(" | ");
  return `# ${p.title}\n\n${meta}\n\n${body.trim()}`;
}

export async function buildLlmsIndex(): Promise<string> {
  const [posts, categories, tags, repos, modelSlugs, providerSlugs] = await Promise.all([
    listAllPostsForSeo(),
    listCategories(),
    listTagsWithCount(),
    listShowcaseRepos(),
    listModelPageSlugs(),
    listProviderPageSlugs(),
  ]);

  const siteTitle = await getSiteTitle();
  const lines: string[] = [
    `# ${siteTitle}(${siteHost()})`,
    "",
    `> ${AUTHOR_NAME} 的 AI 工程实战原创博客:第一人称、可复现(含失败案例)的人机协同实战记录,主题覆盖 Claude Code / MCP / LLM 训练与评测。文章同时为人与智能体而写:每篇均可在 URL 后加 .md 获取 Markdown 原文(付费/登录可见文章仅返回预览);全量内容见 /llms-full.txt(超长分页 llms-full-2.txt 起,同样不含门禁文全文)。`,
    "",
    "## 站点",
    "",
    `- [首页](${absoluteUrl("/")})`,
    `- [全部文章](${absoluteUrl("/articles/")})`,
    `- [开源项目](${absoluteUrl("/projects/")})`,
    `- [专题](${absoluteUrl("/topics/")})(参考工具聚合:模型价格速查等)`,
    `- [AI 模型价格速查](${absoluteUrl("/pricing/")})(官方一手牌价:模型 API 输入/输出价与 Coding Plan 套餐;人民币计价,单位见各行标注——元/百万 tokens、元/秒、元/张)`,
    `- [模型降价史](${absoluteUrl("/pricing/changes/")})(官方牌价变动记录:哪个模型、何时、从多少降到多少)`,
    `- [AI 智能指数](${absoluteUrl("/ai-index/")})(Epoch ECI 能力层 + 新闻冲击分:逐模型能力分与每日指数)`,
    `- [AI 榜单](${absoluteUrl("/leaderboards/")})(模型能力与价格分布、GitHub 项目热度榜)`,
    `- [归档](${absoluteUrl("/archive/")})`,
    `- [关于](${absoluteUrl("/about/")})`,
    `- [用户协议](${absoluteUrl("/agreement/")})`,
    `- [隐私政策](${absoluteUrl("/privacy/")})`,
    "",
    "## 机器面(Markdown 直出)",
    "",
    "文章 URL 后加 .md 即得 Markdown 原文;canonical 路径带尾斜杠,两种拼法都可用:",
    "",
    "- 单篇 Markdown:/post/<id>-<slug>.md 或 /post/<id>-<slug>/.md",
    "- 请求头带 Accept: text/markdown 时,文章页直接返回 Markdown(与 HTML 页同源同内容)",
    "- 全量文章 Markdown(超长分页):/llms-full.txt,后续分片 /llms-full-2.txt、/llms-full-3.txt…",
    "- 付费/登录可见文章只返回服务端预览(与网页口径一致,不含全文)",
    "",
    "## 结构化数据(JSON-LD)",
    "",
    "- 文章页:Article(标题、作者、发布日期、正文)",
    "- 模型价格速查:ItemList + Product(含各档位价格规格)",
    "- 模型维度页:Product + Offer(厂商牌价、完整档位价、基准口径)",
    "- 厂商维度页:Organization(收录型号数、来源类型、降价史)",
    "- 模型降价史:ItemList + 价格规格",
    "- AI 智能指数:Dataset(每日指数序列与 ECI 模型排行)",
    "- AI 榜单:ItemList",
    "- 开源项目:SoftwareSourceCode",
    "",
    "## 数据 API(/api/v1,匿名只读)",
    "",
    "机器可读数据面(OpenAPI 3.1 契约;匿名 5000 请求/日;响应带 ETag,If-None-Match 未变回 304):",
    "",
    `- [OpenAPI 契约](${absoluteUrl("/api/v1/openapi.json")}):完整字段说明,可直接生成客户端`,
    `- MCP 数据工具:POST ${absoluteUrl("/mcp")}(Streamable HTTP,免鉴权;工具 get_model_pricing / compare_model_pricing / get_index_daily;tools/call 每日 1000 次,与数据面分池),Claude/ChatGPT 等可直接挂载`,
    "- 牌价列表:GET /api/v1/pricing/models?provider=&modality=&unit=&cursor=&updated_since=(每家渠道一条报价,含计价口径句与逐字可抄 citation;游标翻页)",
    "- 单模型全量:GET /api/v1/pricing/models/{slug}(主报价 + 各渠道报价)",
    "- 智能指数:GET /api/v1/index/daily?from=&to=(每日指数序列 + 逐模型 ECI)",
    "- 元信息:GET /api/v1/meta(数据截至日 / 许可 / 配额)",
    "- 许可:CC BY 4.0;行价是基准档价(基准能力 × 最低分辨率),不是全档最低价——判「最低价」说法看 basis_is_floor 字段",
    `- [引用指南与被引证据](${absoluteUrl("/cite/")}):引用格式、逐字示例、三条取数路径(REST/MCP/GitHub 数据集)与「被 AI 引用且说对」的公开样本`,
    "",
    "## 牌价维度页(模型 / 厂商)",
    "",
    "每个模型/厂商一页,含基准价、计价口径、完整档位表与降价史;页面首屏给出一段逐字可抄的引用串(带 ?c=ai 回链标记):",
    "",
    ...dimensionPageLines(modelSlugs, providerSlugs),
    "",
    "## 分类",
    "",
    ...categories.map((c) => `- [${c.name}](${absoluteUrl(`/category/${c.slug}/`)})`),
    "",
    "## 标签",
    "",
    ...tags.map((t) => `- [${t.name}](${absoluteUrl(`/tag/${t.slug}/`)})`),
    "",
    "## 开源项目",
    "",
    ...repos.map((r) => {
      const summary = r.description ? `: ${r.description.replace(/\s+/g, " ").slice(0, 80)}` : "";
      return `- [${r.fullName}](${absoluteUrl(projectPath(r.slug))})${summary}`;
    }),
    "",
    "## 文章",
    "",
  ];
  for (const p of posts) {
    const summary = excerptOf(p).replace(/\s+/g, " ").slice(0, 80);
    const gate = gateOf(p);
    const marker = gate ? ` ${gateNoticeText(gate)}` : "";
    lines.push(
      `- [${p.title}](${absoluteUrl(postPath(p.id, p.slug))})${marker}${summary ? `: ${summary}` : ""}`,
    );
  }
  return lines.join("\n") + "\n";
}

export async function buildLlmsFullParts(): Promise<string[]> {
  const [posts, siteTitle] = await Promise.all([listAllPostsForSeo(), getSiteTitle()]);
  const sections = posts.map(postMarkdown);
  const parts: string[] = [];
  let current: string[] = [];
  let size = 0;
  for (const section of sections) {
    const len = section.length + 4; // "\n\n---\n\n" 分隔
    if (current.length > 0 && size + len > PART_MAX_CHARS) {
      parts.push(current.join("\n\n---\n\n"));
      current = [];
      size = 0;
    }
    current.push(section);
    size += len;
  }
  if (current.length > 0) parts.push(current.join("\n\n---\n\n"));
  const moreList = Array.from(
    { length: Math.max(0, parts.length - 1) },
    (_, i) => `/llms-full-${i + 2}.txt`,
  ).join("、");
  return parts.map((body, i) => {
    const head =
      i === 0
        ? `# ${siteTitle} · 全量文章内容(第 1/${parts.length} 部分)\n${moreList ? `后续部分:${moreList}\n` : "\n"}\n`
        : `# ${siteTitle} · 全量文章内容(第 ${i + 1}/${parts.length} 部分)\n\n`;
    return head + body + "\n";
  });
}
