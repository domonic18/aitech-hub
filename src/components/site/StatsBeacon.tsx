"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

import { CITE_PARAM, parseCiteParam } from "@/lib/seo/citation";

/**
 * 全站 beacon 上报(requirement §3.5):兼容 ISR——缓存页不发服务端计数,
 * 客户端上报天然排除服务端缓存命中;sendBeacon 异步,不阻塞渲染。
 * 站内路由跳转也计 PV(WP 同口径);referrer 仅入口页携带,
 * 站内跳转按 direct 计——与 wp-statistics 的行为一致。
 * /search 页携 q(2026-10-06 搜索词排行):query 变化(如追问 chips 软导航)
 * 也重发,顺带修正换 q 不计 PV 的缺口。useSearchParams 须包 Suspense
 * (site/layout.tsx),否则静态预渲染页 build 报错。
 * 引用回链标记 ?c=ai(2026-11-29 GEO 批):我们生成的 citation 串带该参数,
 * 用户点进来即带 → 上报 cite 供服务端归因「被 AI 引用后回访」。
 */
export default function StatsBeacon(): null {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const qs = searchParams.toString();
  const entryRef = useRef(true);

  useEffect(() => {
    const referrer = entryRef.current ? document.referrer : "";
    entryRef.current = false;
    // trailingSlash 站点 usePathname 无尾斜杠;剥尾斜杠判定,兼容历史带斜杠形态
    const onSearch = pathname.replace(/\/+$/, "") === "/search";
    const q = onSearch ? (searchParams.get("q") ?? "").trim().slice(0, 100) : "";
    // M34 批①:命中数经 SearchHitMeta 挂的 window 全局透传(q 一致才采信,
    // 防软导航陈旧值;0=零结果,是洞察池的内容缺口信号,必须原样上报)
    const meta = (window as { __searchHitMeta?: { q?: string; hits?: number } }).__searchHitMeta;
    const hitCount =
      q !== "" && meta && meta.q === q && typeof meta.hits === "number" ? meta.hits : undefined;
    const cite = parseCiteParam(searchParams.get(CITE_PARAM));
    const payload = JSON.stringify({
      path: pathname,
      referrer,
      ...(q !== "" ? { q, ...(hitCount === undefined ? {} : { hitCount }) } : {}),
      ...(cite ? { cite } : {}),
    });
    try {
      // trailingSlash 站点:直接打带斜杠地址,省一次 308
      navigator.sendBeacon?.("/api/view/", new Blob([payload], { type: "application/json" }));
    } catch {
      // 统计上报失败不影响前台
    }
  }, [pathname, qs, searchParams]);

  return null;
}
