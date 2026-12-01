import type { MetadataRoute } from "next";

import { asciiSlugFromTitle, pinPath } from "@/lib/content/pin-path";
import { listPostSeoIndex } from "@/lib/content/posts";
import { postPath } from "@/lib/content/post-path";
import { listCategories, listTagsWithCount } from "@/lib/content/taxonomy";
import { listProjectsForSeo } from "@/lib/github/public";
import { projectPath } from "@/lib/github/project-path";
import { listPublishedPinsForSeo } from "@/lib/pins/repo";
import { listModelPageSlugs, listProviderPageSlugs } from "@/lib/pricing/model-page-read";
import { modelPagePath, providerPagePath } from "@/lib/pricing/paths";
import { absoluteUrl } from "@/lib/seo/site";

/** sitemap(arch/07-frontend §3:全部 published 文章 + 分类 + 标签 + 项目 + 贴图 + 静态页;lastModified 取 updated_at) */
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [posts, categories, tags, projects, pins, modelSlugs, providerSlugs] = await Promise.all([
    listPostSeoIndex(),
    listCategories(),
    listTagsWithCount(),
    listProjectsForSeo(),
    listPublishedPinsForSeo(),
    listModelPageSlugs(),
    listProviderPageSlugs(),
  ]);

  const staticPages: MetadataRoute.Sitemap = [
    "",
    "/articles/",
    "/projects/",
    "/pins/",
    "/topics/", // 专题聚合(A1):参考工具入口页
    "/pricing/", // M55 批D:牌价速查(双表 SSR 静态页)
    "/pricing/changes/", // M74 批F:降价史(独立路由,爬虫可抓)
    "/ai-index/", // AI 智能指数看板(Epoch ECI 能力层 + 新闻冲击分)
    "/cite/", // 引用档案(GEO ⑯):引用格式/许可/被引证据——被引用也是可引用素材
    "/archive/",
    "/about/",
    "/agreement/",
    "/privacy/",
  ].map((p) => ({ url: absoluteUrl(p), changeFrequency: "weekly", priority: p === "" ? 1 : 0.6 }));
  const categoryPages: MetadataRoute.Sitemap = categories.map((c) => ({
    url: absoluteUrl(`/category/${c.slug}/`),
    changeFrequency: "daily",
    priority: 0.7,
  }));
  const tagPages: MetadataRoute.Sitemap = tags.map((t) => ({
    url: absoluteUrl(`/tag/${t.slug}/`),
    changeFrequency: "weekly",
    priority: 0.5,
  }));
  const postPages: MetadataRoute.Sitemap = posts.map((p) => ({
    url: absoluteUrl(postPath(p.id, p.slug)),
    lastModified: p.updatedAt,
    changeFrequency: "monthly",
    priority: 0.8,
  }));
  // 项目详情 lastModified 跟 README/meta 同步跳写(无变化轮次不 bump,见 sync.ts)
  const projectPages: MetadataRoute.Sitemap = projects.map((p) => ({
    url: absoluteUrl(projectPath(p.slug)),
    lastModified: p.updatedAt,
    changeFrequency: "daily",
    priority: 0.7,
  }));
  const pinPages: MetadataRoute.Sitemap = pins.map((p) => ({
    url: absoluteUrl(pinPath(p.id, asciiSlugFromTitle(p.title))),
    lastModified: p.updatedAt,
    changeFrequency: "weekly",
    priority: 0.7,
  }));
  // 牌价维度页(GEO 第 2 周批):模型页与厂商页各有对方没有的数据表;模型页只收
  // 「有独有数据表」的(见 listModelPageSlugs),薄页不进 sitemap。
  const pricingModelPages: MetadataRoute.Sitemap = modelSlugs.map((slug) => ({
    url: absoluteUrl(modelPagePath(slug)),
    changeFrequency: "weekly",
    priority: 0.5,
  }));
  const pricingProviderPages: MetadataRoute.Sitemap = providerSlugs.map((slug) => ({
    url: absoluteUrl(providerPagePath(slug)),
    changeFrequency: "weekly",
    priority: 0.6,
  }));

  return [
    ...staticPages,
    ...categoryPages,
    ...tagPages,
    ...projectPages,
    ...pinPages,
    ...postPages,
    ...pricingModelPages,
    ...pricingProviderPages,
  ];
}
