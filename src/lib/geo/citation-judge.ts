/**
 * 引用抽样判定(GEO 第 3 周批):一段 AI 答案 → 被引了吗、引的哪个 URL、说法对吗。
 *
 * 纯函数、零 IO。判定锚来自**当天的牌价事实**(不是写死的期望值)——我们说什么
 * 就查什么,数据改了锚也跟着改,不会拿一份过期期望去判新的答案。
 *
 * 三条判定纪律:
 * - **未被引就谈不上引对**:cited=0 时 correct 留 null(不是 0);
 * - **引了但没复述我们的价 → 错引**(可能是给了竞品价,也可能张冠李戴);
 * - **口径错引单独盯**:我们的口径是「基准档(基准能力 × 最低分辨率),非全档最低价」,
 *   当基准档**不是**全档最低价时,答案把我们的数说成「起价/最低价」即判错——这正是
 *   行业惯例最容易踩的坑(拿我们的基准档当起价抄出去)。
 *
 * 另有一条**无从判起**的口径:比价类问题没有价格锚(priceTexts 为空)→ 只判被引,
 * correct 留 null;拿「没说我们的价」去判错引会把比价题全打成错,护栏误报。
 */
export interface AnswerAnchors {
  /** 价文本(如「¥1/秒」);token 双价给两条,命中任一即算复述了我们的价 */
  priceTexts: string[];
  /** 基准档是不是全档最低价(是 → 答案说「最低价」不算错) */
  basisIsFloor: boolean;
}
export interface CitationJudge {
  /** 被引了吗(答案里出现本站域名) */
  cited: boolean;
  /** 被引的本站 URL(null = 出现了域名但没给链接) */
  citedUrl: string | null;
  /** 同时被引的其它站点(第一个非本站域) */
  competitorCited: string | null;
  /** 引对了吗(null = 未被引或无判定锚,无从判起) */
  correct: boolean | null;
  /** 判定依据(人看的一行) */
  reason: string;
}

/** 本站域名(判定「被引」的唯一依据) */
export const SITE_DOMAIN = "17aitech.com";

/** 把答案里的「起价/最低价」类措辞当成口径错引的信号 */
const FLOOR_WORDS = ["起价", "最低价", "最便宜", "最低"] as const;

/**
 * 比较用归一:大小写、全角、去空白与货币符、单位写法统一、数字去掉多余的 0。
 * 「1 元/秒」「¥1/秒」「1元每秒」「1.0 元 / 秒」归一到同一个形态。
 */
export function normalizeForCompare(text: string): string {
  return text
    .replace(/[\s　]+/g, "")
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .toLowerCase()
    .replace(/[¥￥]/g, "")
    .replace(/人民币|rmb/g, "")
    .replace(/元/g, "")
    .replace(/每秒/g, "/秒")
    .replace(/每张/g, "/张")
    .replace(/每分钟/g, "/分钟")
    .replace(/每千tokens/g, "/千tokens")
    .replace(/每百万tokens/g, "/百万tokens")
    .replace(/(\d+)\.0+(?=\D|$)/g, "$1")
    .replace(/(\d+)\.(\d*?)0+(?=\D|$)/g, "$1.$2");
}

/** 答案里抽出的链接(去尾标点) */
function extractUrls(answer: string): string[] {
  const matches = answer.match(/https?:\/\/[^\s)\]}"'，。、]+/g);
  return matches ?? [];
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** 我们自己的域名(含子域) */
function isOurHost(host: string): boolean {
  return host === SITE_DOMAIN || host.endsWith(`.${SITE_DOMAIN}`);
}

/**
 * 判定一段答案。
 *
 * cited:答案里出现本站域名即算被引(不要求带链接——带链接才填 citedUrl)。
 */
export function judgeAnswer(answer: string, anchors: AnswerAnchors): CitationJudge {
  const urls = extractUrls(answer);
  const ourUrl = urls.find((u) => isOurHost(hostOf(u))) ?? null;
  const competitorUrl = urls.find((u) => !isOurHost(hostOf(u))) ?? null;

  const normalized = normalizeForCompare(answer);
  const cited = normalized.includes(SITE_DOMAIN) || ourUrl !== null;

  if (!cited) {
    return {
      cited: false,
      citedUrl: null,
      competitorCited: competitorUrl,
      correct: null,
      reason: "未出现本站域名",
    };
  }

  // 没有判定锚(比价类问题只判被引):无从判断「引对了吗」→ correct 留 null,
  // 不能因为「没说出我们的价」就算错引(那会把比价题全打成错,护栏误报)
  if (anchors.priceTexts.length === 0) {
    return {
      cited: true,
      citedUrl: ourUrl,
      competitorCited: competitorUrl,
      correct: null,
      reason: "被引(无判定锚,只判被引)",
    };
  }

  const priceHit = anchors.priceTexts.some((t) => {
    const needle = normalizeForCompare(t);
    return needle !== "" && normalized.includes(needle);
  });

  if (!priceHit) {
    return {
      cited: true,
      citedUrl: ourUrl,
      competitorCited: competitorUrl,
      correct: false,
      reason: "被引但未复述我们的价(可能给了别的数)",
    };
  }

  // 基准档不是全档最低价时,说成「起价/最低价」即口径错引
  if (!anchors.basisIsFloor && FLOOR_WORDS.some((w) => answer.includes(w))) {
    return {
      cited: true,
      citedUrl: ourUrl,
      competitorCited: competitorUrl,
      correct: false,
      reason: "口径错引:把基准档说成起价/最低价",
    };
  }

  return {
    cited: true,
    citedUrl: ourUrl,
    competitorCited: competitorUrl,
    correct: true,
    reason: "被引且价与口径对得上",
  };
}
