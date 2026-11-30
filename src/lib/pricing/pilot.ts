/**
 * 牌价维度页的试点清单(GEO 第 2 周批)。
 *
 * 为什么先只这几个:事实卡的措辞与字段契约要先在四种数据形态上验证过——
 * 视频积分折算(1 元/积分)、图片带输入参考价、文本上下文阶梯、厂商多型号聚合。
 * 验证通过再批量铺(§10.1 决策 4:先做试点页)。
 *
 * 路由本身是**通用**的:任何有 enabled 行的模型/厂商都能出页(读侧按 slug 解析)。
 * 这份清单只是**对外公告的目录**(llms.txt 与内链入口)——批量铺开时改这里即可,
 * 不必改路由。
 *
 * 标签与摘要手写而非从库里取:llms.txt 是给 agent 读的目录,每次构建都去查全量
 * 牌价表不划算;型号名极稳定,变了再改这里。
 */
export interface PilotPage {
  /** slug(与 /pricing/model/<slug>/ 一致) */
  slug: string;
  /** 展示名 */
  label: string;
  /** 一句话摘要 */
  summary: string;
}

/** 试点模型页(模型×3) */
export const PILOT_MODEL_PAGES: readonly PilotPage[] = [
  {
    slug: "kling-4-0",
    label: "可灵 Kling 4.0",
    summary: "文生视频基准价(元/秒)、各分辨率档位与积分折算口径",
  },
  {
    slug: "kling-image-4-0",
    label: "可灵 Kling Image 4.0",
    summary: "文生图基准价(元/张)与各分辨率档位",
  },
  {
    slug: "deepseek-v3-2",
    label: "DeepSeek V3.2",
    summary: "文本输入/输出价(元/百万 tokens)与上下文分档",
  },
];

/** 试点厂商页(厂商×1) */
export const PILOT_PROVIDER_PAGES: readonly PilotPage[] = [
  {
    slug: "kuaishou-kling",
    label: "快手可灵",
    summary: "该厂商全部型号、来源类型(一手价)与降价史",
  },
];
