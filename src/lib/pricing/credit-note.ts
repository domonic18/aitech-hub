/**
 * 积分口径注记(采集写 / 读侧解析共用同一份格式定义)。
 *
 * 为什么要有这个文件:行价 = 基准能力 × 最低分辨率档,而「基准档是哪一档」与
 * 「积分怎么折成元」这两个事实**只在 note 里**(采集那一刻才知道)。GEO 事实卡与
 * 引用串要逐字复述它们,若读侧另算一遍(重新挑档、重新查积分单价),就是第二套
 * 口径 → 口径错引。故格式与解析同处一处,改格式即改解析。
 *
 * 格式(可灵视频 / 可灵图片 / Vidu 同款):
 *   [官方页爬虫 2026-11-27] Kling 4.0 · 无输入视频·720p(1 积分/秒,1 积分 = 1 元)
 *
 * ⚠️ 采集侧改这个格式必须同步改 parseCreditNote,并更新既有单测。
 */

/** 注记里解析出的事实 */
export interface CreditNote {
  /** 采集日(YYYY-MM-DD) */
  day: string;
  /** 型号原文(厂商页面上的写法) */
  model: string;
  /** 基准档位标签(能力·分辨率) */
  label: string;
  /** 基准档的积分数 */
  credits: number;
  /** 计价单位原文(积分/秒、积分/张) */
  per: string;
  /** 积分单价(元/积分);null = 该注记没记单价 */
  rate: number | null;
}

/**
 * 注记格式(采集侧唯一出口)。
 * `model` 与 `label` 之间用「 · 」分隔(带空格),档位内部用「·」(无空格)——
 * 两种分隔符刻意不同,解析才不会被型号名里的分隔符带偏。
 */
export function formatCreditNote(n: CreditNote): string {
  const head = `[官方页爬虫 ${n.day}] ${n.model} · ${n.label}(${n.credits} ${n.per}`;
  return n.rate === null ? `${head})` : `${head},1 积分 = ${n.rate} 元)`;
}

const NOTE_RE =
  /^\[官方页爬虫 (\d{4}-\d{2}-\d{2})\] (.+?) · (.+?)\(([\d.]+) (积分\/[^\s)]+)(?:,1 积分 = ([\d.]+) 元)?\)$/;

/**
 * 注记 → 事实;不是本格式(或为空)→ null。
 * 认不出就返回 null,绝不猜——事实卡据此退回通用口径句。
 */
export function parseCreditNote(note: string | null | undefined): CreditNote | null {
  if (note === null || note === undefined) return null;
  const m = NOTE_RE.exec(note.trim());
  if (m === null) return null;
  const rate = m[6];
  return {
    day: m[1]!,
    model: m[2]!,
    label: m[3]!,
    credits: Number(m[4]!),
    per: m[5]!,
    rate: rate === undefined ? null : Number(rate),
  };
}
