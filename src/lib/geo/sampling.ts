/**
 * 引用抽样实验的问题集与平台清单(GEO 第 3 周批)。
 *
 * 为什么要有抽样:外部引用**零观测**——我们不知道 AI 答的时候引没引我们、引的哪个
 * URL、说的是不是我们的口径。唯一能发现「口径被说错」的机制就是定期抽样:
 * 拿真实问题去各家 AI 搜索问一遍,把答案收回来判定(判定见 citation-judge.ts)。
 *
 * 问题集的三条纪律:
 * - **问得像真人**:句式用用户口吻(「多少钱一张」而不是「请给出价格」);
 * - **锚来自当天牌价事实**,不写死期望值(数据变了锚跟着变,不会拿过期期望判新答案);
 * - **覆盖四种数据形态**:per_second 积分源 / per_image 带输入价 / per_1m_tokens 文本双价 /
 *   厂商聚合面——四种口径错引的表现各不相同,只测一种等于没测。
 *
 * 纯函数、零 IO(问题集本身不查库;锚由服务端 citation-check.ts 现算)。
 */

/** 抽样平台(六家 AI 搜索/助手) */
export interface SamplingPlatform {
  key: string;
  label: string;
}

export const SAMPLING_PLATFORMS: readonly SamplingPlatform[] = [
  { key: "chatgpt", label: "ChatGPT" },
  { key: "perplexity", label: "Perplexity" },
  { key: "doubao", label: "豆包" },
  { key: "yuanbao", label: "腾讯元宝" },
  { key: "kimi", label: "Kimi" },
  { key: "metaso", label: "秘塔 AI 搜索" },
];

/** 平台 key → 中文标签(后台与周报共用) */
export const SAMPLING_PLATFORM_LABELS: Record<string, string> = Object.fromEntries(
  SAMPLING_PLATFORMS.map((p) => [p.key, p.label]),
);

/** 一道抽样问题 */
export interface SamplingQuestion {
  /** 稳定 id(记录表按 id+平台去重,改句不改 id) */
  id: string;
  /** 问句原文(照抄进 AI 搜索框) */
  question: string;
  /**
   * 目标模型 slug(期望答案的锚来自该模型的牌价事实)。
   * null = 比价/清单类问题,没有单一锚——只判「被引没被引」,不判引对否。
   */
  modelSlug: string | null;
  /** 覆盖的数据形态(周报分组用) */
  shape: "per_second" | "per_image" | "token" | "vendor" | "compare";
}

export const SAMPLING_QUESTIONS: readonly SamplingQuestion[] = [
  // ── per_second(积分折算口径:最容易被说成「起价」的一类)──
  {
    id: "kling-v3-price",
    question: "可灵 v3 视频生成 API 一秒多少钱?",
    modelSlug: "kling-v3",
    shape: "per_second",
  },
  {
    id: "kling-v2-6-price",
    question: "Kling 2.6 的 API 收费标准是什么?按秒还是按条?",
    modelSlug: "kling-v2-6",
    shape: "per_second",
  },
  {
    id: "happyhorse-t2v-price",
    question: "happyhorse 1.1 文生视频 API 一秒多少钱?",
    modelSlug: "happyhorse-1-1-t2v",
    shape: "per_second",
  },
  {
    id: "video-api-compare",
    question: "国内文生视频 API 价格对比,哪家最便宜?",
    modelSlug: null,
    shape: "compare",
  },
  // ── per_image(带输入价/输出价两档)──
  {
    id: "qwen-image-3-price",
    question: "通义千问 Qwen-Image 3.0 生图 API 一张多少钱?",
    modelSlug: "qwen-image-3-0",
    shape: "per_image",
  },
  {
    id: "seedream-5-pro-price",
    question: "豆包 Seedream 5.0 Pro 的 API 价格是多少?",
    modelSlug: "doubao-seedream-5-0-pro",
    shape: "per_image",
  },
  {
    id: "wan-t2i-price",
    question: "通义万相 2.2 闪电版生图 API 单价?",
    modelSlug: "wan2-2-t2i-flash",
    shape: "per_image",
  },
  {
    id: "image-api-compare",
    question: "文生图 API 价格排行,一张几块钱?",
    modelSlug: null,
    shape: "compare",
  },
  // ── token 双价(输入价 ≠ 输出价,最常被混说)──
  {
    id: "deepseek-v3-2-price",
    question: "DeepSeek V3.2 API 输入和输出分别多少钱每百万 tokens?",
    modelSlug: "deepseek-v3-2",
    shape: "token",
  },
  {
    id: "deepseek-v4-pro-price",
    question: "DeepSeek V4 Pro 的 API 定价是多少?",
    modelSlug: "deepseek-v4-pro",
    shape: "token",
  },
  {
    id: "kimi-k2-5-price",
    question: "Kimi K2.5 API 每百万 tokens 收费多少?",
    modelSlug: "kimi-k2-5",
    shape: "token",
  },
  {
    id: "glm-5-2-price",
    question: "智谱 GLM-5.2 API 价格是多少?",
    modelSlug: "glm-5-2",
    shape: "token",
  },
  {
    id: "hunyuan-a13b-price",
    question: "腾讯混元 A13B API 输入输出价格?",
    modelSlug: "hunyuan-a13b",
    shape: "token",
  },
  {
    id: "doubao-seed-2-1-pro-price",
    question: "豆包 Seed 2.1 Pro API 多少钱一百万 tokens?",
    modelSlug: "doubao-seed-2-1-pro",
    shape: "token",
  },
  {
    id: "text-api-compare",
    question: "国产大模型 API 价格对比,输入输出分别多少钱?",
    modelSlug: null,
    shape: "compare",
  },
  // ── 厂商聚合面(同一模型多家供应方,比价口径)──
  {
    id: "siliconflow-vendor",
    question: "硅基流动平台上 DeepSeek 的 API 价格是多少?",
    modelSlug: "deepseek-v3-2",
    shape: "vendor",
  },
  {
    id: "bailian-vendor",
    question: "阿里云百炼平台上的通义模型 API 怎么收费?",
    modelSlug: "qwen-image-3-0",
    shape: "vendor",
  },
  {
    id: "volcengine-vendor",
    question: "火山方舟上豆包 Seedream 的调用单价是多少?",
    modelSlug: "doubao-seedream-5-0-pro",
    shape: "vendor",
  },
  // ── 其它模态(向量/重排/语音)──
  {
    id: "bge-m3-price",
    question: "BGE-M3 向量模型 API 价格?",
    modelSlug: "bge-m3",
    shape: "token",
  },
  {
    id: "bge-reranker-price",
    question: "BGE-Reranker-V2-M3 重排 API 怎么收费?",
    modelSlug: "bge-reranker-v2-m3",
    shape: "token",
  },
  {
    id: "fun-asr-price",
    question: "Fun-ASR 语音识别 API 按什么价?",
    modelSlug: "fun-asr",
    shape: "token",
  },
  // ── 我们**没有**的型号(扩源信号:AI 若引用我们,说明我们缺了却被当成来源)──
  {
    id: "gpt-5-2-price",
    question: "GPT-5.2 API 定价是多少?",
    modelSlug: null,
    shape: "compare",
  },
  {
    id: "claude-api-price",
    question: "Claude 最新模型 API 价格是多少?",
    modelSlug: null,
    shape: "compare",
  },
  {
    id: "gemini-api-price",
    question: "Gemini API 每百万 tokens 多少钱?",
    modelSlug: null,
    shape: "compare",
  },
];

/** 抽样记录的主键维度:同一问题同一平台一条(重跑覆盖) */
export function samplingRecordKey(questionId: string, platform: string): string {
  return `${questionId}|${platform}`;
}
