import type { MetadataRoute } from "next";

import { absoluteUrl } from "@/lib/seo/site";

/**
 * robots(arch/07-frontend §3:允许全部;admin/api disallow;不针对 AI 爬虫设限——GEO 战略)
 *
 * 2026-11-29 批:放开公开只读 JSON。原先 disallow 一刀切 /api,把公开的
 * /api/telegram/public(电报流 JSON)也挡在爬虫外——公开面本就该被索引;
 * 其余 /api/(写面、私有面)仍禁。Allow/Disallow 并存时以更具体的路径为准
 * (Google/Bing/GPTBot 等主流爬虫均遵此规则)。
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/api/telegram/public", "/api/v1/"],
        disallow: ["/admin", "/api/"],
      },
    ],
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
