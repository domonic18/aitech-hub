/** 厂商列表解析单测(M58 批②):各取数形态 + 通用兜底 + 日期解析;纯函数零 IO。 */
import { describe, expect, it } from "vitest";

import {
  parseAnthropicNews,
  parseArticleLinks,
  parseDeepseekSitemap,
  parseKimiBlog,
  parseMonthDayYear,
  parseVendorFeed,
  parseVendorSitemap,
  sortVendorItems,
} from "./parse";

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>OpenAI News</title>
    <item>
      <title>Introducing GPT-5.2</title>
      <link>https://openai.com/index/gpt-5-2/</link>
      <pubDate>Mon, 26 Oct 2026 10:00:00 GMT</pubDate>
      <description><![CDATA[<p>Faster &amp; cheaper model.</p>]]></description>
    </item>
    <item>
      <title>GPT-5.2</title>
      <link>https://openai.com/index/gpt-5-2/</link>
      <pubDate>Mon, 26 Oct 2026 10:00:00 GMT</pubDate>
      <description>duplicate url</description>
    </item>
  </channel>
</rss>`;

describe("parseVendorFeed", () => {
  it("RSS:标题/链接/日期/摘要清洗,同 URL 去重", () => {
    const items = parseVendorFeed(RSS, "https://openai.com/news/rss.xml");
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("Introducing GPT-5.2");
    expect(items[0].url).toBe("https://openai.com/index/gpt-5-2");
    expect(items[0].publishedAt?.toISOString()).toBe("2026-10-26T10:00:00.000Z");
    expect(items[0].summary).toBe("Faster & cheaper model.");
  });
});

// 真机结构(2026-10-30 实探):外层有 article 包裹层,卡片自带 W1FydW_tile /
// W1FydW_featured class;模型发布页在顶级 slug(h2 featured),新闻页在 /news/(h3)
const ANTHROPIC = `<html><body>
<article data-page-top-spacer="condensed"><h1>News</h1>
<section>
<article class="W1FydW_featured">
  <header><p><a class="wN10Da_link" href="/news/announcements">Announcements</a></p><time>Oct 26, 2026</time></header>
  <a class="W1FydW_tileLink" href="/claude-opus-5"><h2 class="tOQyXa_headline-3 W1FydW_featuredTitle">Introducing Claude Opus 5</h2><p class="tOQyXa_body-3 W1FydW_featuredSummary">Our most capable model yet.</p></a>
</article>
<article class="W1FydW_tile">
  <header><time>Oct 20, 2026</time></header>
  <a class="W1FydW_tileLink" href="/news/public-benefit-fund"><h3 class="W1FydW_tileTitle">Investing in the public benefit</h3><p class="tOQyXa_body-3 W1FydW_summary">Fund launch.</p></a>
</article>
<article class="W1FydW_tile"><a class="W1FydW_tileLink" href="/claude-opus-5"><h3 class="W1FydW_tileTitle">重复卡</h3></a></article>
<article class="W1FydW_tile"><h3 class="W1FydW_tileTitle">无链接卡片</h3></article>
<article class="W1FydW_tile"><a class="W1FydW_tileLink" href="https://example.com/x"><h3 class="W1FydW_tileTitle">站外</h3></a></article>
</section></article>
</body></html>`;

describe("parseAnthropicNews", () => {
  it("外层包裹层不截断卡片;顶级 slug 与 /news/ 都收;重复/无链接/站外跳过", () => {
    const items = parseAnthropicNews(ANTHROPIC, "https://www.anthropic.com/news");
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      title: "Introducing Claude Opus 5",
      url: "https://www.anthropic.com/claude-opus-5",
      summary: "Our most capable model yet.",
    });
    expect(items[0].publishedAt?.toISOString()).toBe("2026-10-26T00:00:00.000Z");
    expect(items[1]).toMatchObject({
      title: "Investing in the public benefit",
      url: "https://www.anthropic.com/news/public-benefit-fund",
      summary: "Fund launch.",
    });
    expect(items[1].publishedAt?.toISOString()).toBe("2026-10-20T00:00:00.000Z");
  });
});

describe("sortVendorItems", () => {
  it("发布日倒序;无日期稳定保持原序排最后", () => {
    const mk = (title: string, iso: string | null) => ({
      title,
      url: `https://x.test/${title}`,
      publishedAt: iso === null ? null : new Date(iso),
      summary: "",
    });
    const sorted = sortVendorItems([
      mk("a", null),
      mk("b", "2026-10-01T00:00:00Z"),
      mk("c", null),
      mk("d", "2026-10-20T00:00:00Z"),
    ]);
    expect(sorted.map((i) => i.title)).toEqual(["d", "b", "a", "c"]);
  });
});

// 现网形态(2026-12-22 实探):文章锚点全部 /en/blog/<slug>(#359 改版),导航自指 /blog/;
// fixture 必须含现网形态样本——旧形态停留会让 CI 假绿、线上连败(#346/#359 两次同款)
const KIMI = `<html><body>
<a href="/en/blog/kimi-k3">Kimi K3 发布</a>
<a href="/en/blog/kimi-k3">重复(locale 归一后同 URL)</a>
<a href="/blog/kimi-k2-5">Kimi K2.5 发布</a>
<a href="/en/blog/">博客首页(无 slug)</a>
<a href="/about">关于我们</a>
</body></html>`;

describe("parseKimiBlog", () => {
  it("放行 locale 前缀并归一回无前缀(#359):dedupeKey/seen 锚不随站点 locale 漂", () => {
    const items = parseKimiBlog(KIMI, "https://www.kimi.com/blog");
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      title: "Kimi K3 发布",
      url: "https://www.kimi.com/blog/kimi-k3",
      publishedAt: null,
    });
    expect(items[1]?.url).toBe("https://www.kimi.com/blog/kimi-k2-5");
  });
});

const SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset>
  <url><loc>https://api-docs.deepseek.com/news/news251017</loc></url>
  <url><loc>https://api-docs.deepseek.com/news/news260301</loc></url>
  <url><loc>https://api-docs.deepseek.com/news/news0915</loc></url>
  <url><loc>https://api-docs.deepseek.com/quick_start/pricing</loc></url>
</urlset>`;

const SITEMAP_TRAILING = `<?xml version="1.0" encoding="UTF-8"?>
<urlset>
  <url><loc>https://api-docs.deepseek.com/news/news251017/</loc><changefreq>weekly</changefreq></url>
  <url><loc>https://api-docs.deepseek.com/news/news260301/</loc><changefreq>weekly</changefreq></url>
  <url><loc>https://api-docs.deepseek.com/news/news0915/</loc><changefreq>weekly</changefreq></url>
  <url><loc>https://api-docs.deepseek.com/quick_start/pricing/</loc></url>
</urlset>`;

describe("parseDeepseekSitemap", () => {
  it("只取 news 文章,slug 解日期,按新→旧排序", () => {
    const items = parseDeepseekSitemap(SITEMAP, "https://api-docs.deepseek.com/sitemap.xml");
    expect(items).toHaveLength(3);
    expect(items.map((i) => i.url)).toEqual([
      "https://api-docs.deepseek.com/news/news260301",
      "https://api-docs.deepseek.com/news/news251017",
      "https://api-docs.deepseek.com/news/news0915",
    ]);
    expect(items[0].publishedAt?.toISOString().slice(0, 10)).toBe("2026-03-01");
    // 四位 slug 归 2025(建站年兜底)
    expect(items[2].publishedAt?.toISOString().slice(0, 10)).toBe("2025-09-15");
  });

  it("URL 带尾斜杠照常命中(#346:官方 sitemap 全部带尾斜杠曾致解析 0 条)", () => {
    const items = parseDeepseekSitemap(
      SITEMAP_TRAILING,
      "https://api-docs.deepseek.com/sitemap.xml",
    );
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      url: "https://api-docs.deepseek.com/news/news260301",
    });
    expect(items[0].publishedAt?.toISOString().slice(0, 10)).toBe("2026-03-01");
    expect(items[2].publishedAt?.toISOString().slice(0, 10)).toBe("2025-09-15");
  });
});

// 现网形态(2026-12-22 实探 anthropic.com/sitemap.xml):<url> 块内 loc + lastmod,
// 291 篇 /news/;非文章 URL(顶级 slug/产品页)混在同一个 urlset 里
const ANTHROPIC_SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>https://www.anthropic.com/</loc><lastmod>2026-12-21T19:36:21.053Z</lastmod></url>
<url><loc>https://www.anthropic.com/news/100k-context-windows</loc><lastmod>2026-10-15T06:32:37.000Z</lastmod></url>
<url><loc>https://www.anthropic.com/news/2026-usage-policy-update/</loc><lastmod>2026-10-14T16:52:01.000Z</lastmod></url>
<url><loc>https://www.anthropic.com/claude-opus-5</loc><lastmod>2026-12-01T00:00:00.000Z</lastmod></url>
<url><loc>https://www.anthropic.com/news/no-lastmod</loc></url>
</urlset>`;

describe("parseVendorSitemap", () => {
  it("只收 pathname 命中判据的 <loc>,lastmod 作日期(尾斜杠归一),新→旧,无 lastmod 排最后", () => {
    const items = parseVendorSitemap(
      ANTHROPIC_SITEMAP,
      "https://www.anthropic.com/sitemap.xml",
      /^\/news\/[a-z0-9-]+$/,
    );
    expect(items.map((i) => i.url)).toEqual([
      "https://www.anthropic.com/news/100k-context-windows",
      "https://www.anthropic.com/news/2026-usage-policy-update",
      "https://www.anthropic.com/news/no-lastmod",
    ]);
    expect(items[0]?.publishedAt?.toISOString().slice(0, 10)).toBe("2026-10-15");
    expect(items[2]?.publishedAt).toBeNull();
    expect(items[0]?.title).toBe("");
  });

  it("sitemapindex(无 <url> 条目)→ 0 条,交链上下一条", () => {
    const index = `<sitemapindex><sitemap><loc>https://x.test/sitemap-1.xml</loc></sitemap></sitemapindex>`;
    expect(parseVendorSitemap(index, "https://x.test", /.+/)).toHaveLength(0);
  });
});

// 通用兜底的样本:改版后卡片结构全变、专用解析器认不出,但文章链接仍在
const KIMI_GENERIC = `<html><body>
<a class="card" href="/en/blog/kimi-k3"><h3>Kimi K3 发布</h3></a>
<a href="/en/blog/kimi-k3">同篇再出现</a>
<a href="/en/blog/kimi-k2-5"><img src="x.png"></a>
<a href="/blog/page/2">下一页</a>
<a href="/en/blog/?utm_source=x">带查询串</a>
<a href="https://platform.moonshot.cn/docs">站外</a>
<a href="/en/blog/kimi-k3#section">页内锚点</a>
</body></html>`;

describe("parseArticleLinks", () => {
  it("同源 + 路径判据即收,锚文本可空;去重;排除分页/查询串/站外", () => {
    const items = parseArticleLinks(
      KIMI_GENERIC,
      "https://www.kimi.com/blog",
      /\/blog\/[a-z0-9-]+$/,
    );
    expect(items.map((i) => i.url)).toEqual([
      "https://www.kimi.com/en/blog/kimi-k3",
      "https://www.kimi.com/en/blog/kimi-k2-5",
    ]);
    expect(items[0]?.title).toBe("Kimi K3 发布");
    expect(items[1]?.title).toBe("");
    expect(items[0]?.publishedAt).toBeNull();
  });

  it("路径判据命中不了 → 0 条(链上末位,0 条即源失败交漂移诊断)", () => {
    expect(parseArticleLinks(KIMI_GENERIC, "https://www.kimi.com/blog", /^\/news\//)).toHaveLength(
      0,
    );
  });

  it("baseUrl 非法 → 0 条不抛", () => {
    expect(parseArticleLinks(KIMI_GENERIC, "not a url", /.+/)).toHaveLength(0);
  });
});

describe("parseMonthDayYear", () => {
  it("合法日期解析;非法月份/文本返回 null", () => {
    expect(parseMonthDayYear("Oct 26, 2026")?.toISOString().slice(0, 10)).toBe("2026-10-26");
    expect(parseMonthDayYear("Foo 26, 2026")).toBeNull();
    expect(parseMonthDayYear("no date")).toBeNull();
  });
});
