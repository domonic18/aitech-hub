/**
 * middleware(arch/05-services §3.2/§6,五职合一):
 * 1) /admin 预检:Cookie 存在性 + exp 本地解读(decodeJwt 不验签、不查 Redis、不依赖
 *    AUTH_SECRET)——防伪不靠 middleware,完整校验在 guard.ts;
 * 2) request id:全路由生成并回写 X-Request-Id(响应头),排障对账用;
 * 3) 爬虫抓取入账(2026-10-07 方案B;2026-10-09 方案A扩 GEO 面):已命名爬虫
 *    (bots.ts 名单)抓 HTML 页面,以及任何 UA 抓 GEO 机器面(llms*.txt/文章 .md,
 *    geo.ts 分类)时,waitUntil 内部端点异步记 PV——爬虫不发 beacon,这是唯一
 *    逐请求捕获点;失败静默(统计尽力而为,不影响主链路);
 * 4) 当前路径注入请求头 x-pathname(P2-23):server component 取不到自身路径,
 *    requireAdminPage 深链回跳以此为准;
 * 5) 旧 WP query 形态承接:/?p=<wpId> rewrite 进 /legacy/wp-p/<id>/(查库 301
 *    文章页);/?tag=<名> 301 到 /tag/<归一 slug>/(真跳转传达 canonical);
 *    首页 ISR 不受影响,详见 lib/content/legacy-decide.ts;
 * 6) 机器面 Markdown 变体 rewrite(2026-11-29 GEO 批):canonical 文章路径带
 *    尾斜杠,agent 照 llms.txt 指引拼出的 /post/<id>-<slug>/.md 原先 404
 *    (线上实测),连同 Accept: text/markdown 协商一并归一到 /md/post/<seg>。
 */
import { decodeJwt } from "jose";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";

import { ACCESS_COOKIE_NAME, ADMIN_LOGIN_PATH, ADMIN_PATH_PREFIX } from "@/lib/auth/constants";
import { tagRedirectTarget, wpQueryTarget } from "@/lib/content/legacy-decide";
import { classifyBotUa } from "@/lib/stats/bots";
import { classifyGeoSurface } from "@/lib/stats/geo";
import { markdownVariantTarget } from "@/lib/seo/markdown-variant";

// 仅引用零依赖常量模块(auth/constants.ts 不 import env/jose,边缘环境安全);
// 预检只做 Cookie 存在性 + exp 本地解读,防伪在 guard.ts;
// stats/bots.ts 同为零依赖纯函数(勿引 classify.ts,node:crypto 进不了边缘)

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|assets/).*)"],
};

/** 非页面路径:API/订阅源/站点地图/带扩展名的静态资源,均不入爬虫统计 */
const BOT_PATH_SKIP_RE = /^\/api\/|^\/feed(\/|$)|^\/sitemap|^\/robots\.txt$|\/[^/]*\.[a-z0-9]+$/i;

/** waitUntil 打内部入账端点;统计尽力而为,端点抖动不影响页面响应 */
function fireStatsBot(ua: string, body: string, reqUrl: string, event: NextFetchEvent): void {
  const target = new URL("/api/stats/bot", reqUrl);
  event.waitUntil(
    fetch(target, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-original-ua": ua.slice(0, 512),
        origin: target.origin,
      },
      body,
    }).catch(() => undefined),
  );
}

export async function middleware(req: NextRequest, event: NextFetchEvent): Promise<NextResponse> {
  const requestId = crypto.randomUUID();

  // trailingSlash:true 下实际请求带尾斜杠(/admin/login/),豁免必须按去尾斜杠口径,
  // 否则登录页自身进保护分支 → 重定向环(e2e 用例 6 发现的 M4 回归)
  const pathname = req.nextUrl.pathname;
  const bare = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;

  if (bare.startsWith(ADMIN_PATH_PREFIX) && bare !== ADMIN_LOGIN_PATH) {
    let alive = false;
    const token = req.cookies.get(ACCESS_COOKIE_NAME)?.value;
    if (token) {
      try {
        alive = (decodeJwt(token).exp ?? 0) * 1000 > Date.now();
      } catch {
        alive = false; // 非法/过期 → 预检不过,完整校验也不该放行
      }
    }
    if (!alive) {
      const url = req.nextUrl.clone();
      url.pathname = ADMIN_LOGIN_PATH;
      url.search = "";
      url.searchParams.set("next", bare);
      const redirectRes = NextResponse.redirect(url);
      redirectRes.headers.set("X-Request-Id", requestId);
      return redirectRes;
    }
  }

  // 机器面 Markdown 变体(2026-11-29 GEO 批):三种形态(无斜杠 .md / 斜杠 .md /
  // Accept 协商)统一 rewrite 到内部 /md/post/<seg>。识别纯函数,边缘可跑。
  const mdTarget = markdownVariantTarget(pathname, req.headers.get("accept"));

  // 爬虫/GEO 抓取入账:仅 GET;UA/路径分类在边缘侧零依赖完成,入账走内部端点
  // (middleware 运行时无 redis/pg)。origin 显式带上——内部端点的同源校验
  // 以请求 host 比对,两侧同源于 target URL,任何代理拓扑下自洽。
  const ua = req.headers.get("user-agent");
  if (req.method === "GET" && ua) {
    // GEO 机器面(llms*.txt / 文章 .md / Markdown 协商形态)任何 UA 都入账——
    // 长尾 Agent 不可枚举,未识别记 unknown-agent(2026-10-09 方案A);须先于
    // BOT_PATH_SKIP_RE 判,点扩展名规则会跳过全部 .md/.txt
    const geoSurface = mdTarget !== null ? "post_md" : classifyGeoSurface(bare);
    const bot = classifyBotUa(ua);
    if (geoSurface) {
      fireStatsBot(ua, JSON.stringify({ path: bare }), req.url, event);
    } else if (bot && !BOT_PATH_SKIP_RE.test(bare)) {
      // 已命名爬虫抓 HTML 页面(2026-10-07 方案B口径)。带上 path:维度页的
      // agent 台账要解析「它想抓哪个模型」(GEO 第 3 周批),端点侧按 path 分类,
      // 不信任调用方声明的字符串
      fireStatsBot(ua, JSON.stringify({ path: bare }), req.url, event);
    }
  }

  // Markdown 变体 rewrite(机器面):canonical 文章页按 Accept 协商或 .md 后缀
  // 改投 /md/post/<seg>。search 丢弃(.md 形态不带业务 query);寻址仍走路由层。
  if (mdTarget !== null && (req.method === "GET" || req.method === "HEAD")) {
    const url = req.nextUrl.clone();
    url.pathname = mdTarget;
    url.search = "";
    const rewriteRes = NextResponse.rewrite(url);
    rewriteRes.headers.set("X-Request-Id", requestId);
    return rewriteRes;
  }

  // 旧 WP query 形态 /?p=<wpId>:rewrite 进 legacy 兜底路由(地址栏不变,由其查库
  // 301 文章页/410)。放在爬虫入账之后——301 不算页面渲染,但 UA 侧抓取观测照记。
  // 纯函数判形,不查库;非数字 p(爬虫 fuzz)放行渲染首页,与现状一致。
  // 首页 ISR 不受影响:只有带合法 p 的请求才 rewrite,其余直通静态页。
  // GET/HEAD 都拦:爬虫常用 HEAD 探测旧链,承接语义应一致。
  if ((req.method === "GET" || req.method === "HEAD") && bare === "/") {
    const wpTarget = wpQueryTarget(req.nextUrl.searchParams.get("p"));
    if (wpTarget) {
      const url = req.nextUrl.clone();
      url.pathname = wpTarget;
      url.search = "";
      const rewriteRes = NextResponse.rewrite(url);
      rewriteRes.headers.set("X-Request-Id", requestId);
      return rewriteRes;
    }
  }

  // 旧 WP query 形态 /?tag=<名>:301 到 /tag/<归一 slug>/。必须是真跳转(不能
  // rewrite):tag 页是 ISR 页,rewrite 直接渲染 200 且地址栏不动,canonical
  // 永不传达;301 让浏览器/爬虫拿到 canonical。归一/判值在纯函数内(零 IO);
  // p 与 tag 同带时 p 优先(文章更具体,上一分支已 rewrite 返回);tag 页自身
  // 未命中新站 tag 时走 resolveTaxonomy 的 legacy_url_map 兜底(404/301)。
  if ((req.method === "GET" || req.method === "HEAD") && bare === "/") {
    const tagTarget = tagRedirectTarget(req.nextUrl.searchParams.get("tag"));
    if (tagTarget) {
      const url = req.nextUrl.clone();
      url.pathname = tagTarget;
      url.search = "";
      const tagRes = NextResponse.redirect(url, 301);
      tagRes.headers.set("X-Request-Id", requestId);
      return tagRes;
    }
  }

  // 当前路径注入请求头(P2-23):server component 无 self-path 可查,页面守卫
  // requireAdminPage 深链回跳依赖此头;x-invoke-path/x-matched-path 均非 Next 15
  // 可靠面,middleware matcher 覆盖全部页面路由故本头为可信源(登录页侧仍二次校验)
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-pathname", bare);

  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("X-Request-Id", requestId);
  return res;
}
