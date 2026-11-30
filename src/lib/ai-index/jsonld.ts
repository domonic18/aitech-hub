/**
 * AI 智能指数的结构化数据(GEO 第 2 周批)。纯函数、零库依赖零 env。
 *
 * 为什么用 Dataset:这个页面的产出是**一串可被引用的数值**(每日智能指数、
 * 能力基线、冲击分、ECI 模型排行),不是一篇文章。Dataset + variableMeasured
 * + temporalCoverage 让机器能直接取到「截至某日的指数是多少」,不用解析图表。
 */
import type { EciModelRow } from "./capability";

/** 每日指数行(与 read.ts 的 AiIndexDailyRow 同形;此处只声明用到的字段) */
export interface IndexDailyRow {
  date: string;
  capability: number | null;
  velocity: number;
  acceleration: number;
  intelligenceIndex: number;
  eventCount: number;
}

/**
 * 指数页 JSON-LD(Dataset)。
 * 数据为空时返回 null——空表不产出结构化数据(不宣称没有的数据)。
 */
export function buildAiIndexJsonLd(input: {
  url: string;
  daily: IndexDailyRow[];
  topModels: EciModelRow[];
  siteName: string;
}): Record<string, unknown> | null {
  const { daily, topModels } = input;
  if (daily.length === 0 && topModels.length === 0) return null;
  const latest = daily.length > 0 ? daily[daily.length - 1]! : null;
  const first = daily.length > 0 ? daily[0]! : null;
  const measured: Record<string, unknown>[] = [];
  if (latest !== null) {
    measured.push({
      "@type": "PropertyValue",
      name: "AI 智能指数",
      value: latest.intelligenceIndex,
      unitText: "指数(0–100)",
    });
    if (latest.capability !== null) {
      measured.push({
        "@type": "PropertyValue",
        name: "能力基线(Epoch ECI 归一)",
        value: latest.capability,
        unitText: "0–100",
      });
    }
    measured.push({
      "@type": "PropertyValue",
      name: "事件冲击分",
      value: latest.velocity,
    });
    measured.push({
      "@type": "PropertyValue",
      name: "当日事件数",
      value: latest.eventCount,
    });
  }
  const frontier = topModels[0];
  if (frontier !== undefined) {
    measured.push({
      "@type": "PropertyValue",
      name: "当前能力前沿 ECI",
      value: frontier.eci,
      description: `${frontier.displayName}(${frontier.organization})`,
    });
  }
  return {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: "AI 智能指数",
    description:
      "AI 智能指数每日序列:Epoch 能力刻度(ECI)给出能力水位,电报流事件给出冲击脉冲,两者合成每日智能指数。",
    url: input.url,
    creator: { "@type": "Organization", name: input.siteName },
    ...(first !== null && latest !== null
      ? { temporalCoverage: `${first.date}/${latest.date}` }
      : {}),
    ...(latest !== null ? { dateModified: latest.date } : {}),
    measurementTechnique: "Epoch 能力刻度(ECI)+ 电报流事件冲击合成",
    variableMeasured: measured,
    distribution: [
      {
        "@type": "DataDownload",
        encodingFormat: "text/html",
        contentUrl: input.url,
      },
    ],
  };
}
