"use client";

/**
 * 引用抽样板(GEO 第 3 周批):问题 × 平台,贴答案 → 服务端判定 → 落表。
 *
 * 为什么是后台界面而不是脚本:抽样结果直接决定**对外周报与错引率护栏**,得是
 * 站内人/agent 看得见的入口;且写库走既有后台通道(不直连生产库)。
 *
 * 用法:左边选题 → 右边把六家平台的答案贴进对应框 → 「记录」逐条判定落表。
 */
import { useCallback, useEffect, useState } from "react";

import type { ApiEnvelope } from "@/lib/http/response";

interface Platform {
  key: string;
  label: string;
}

interface SheetRow {
  questionId: string;
  question: string;
  shape: string;
  anchors: { priceTexts: string[]; basisIsFloor: boolean } | null;
  anchorText: string | null;
}

interface Summary {
  total: number;
  cited: number;
  judged: number;
  wrong: number;
  citeRate: number;
  wrongRate: number;
  items: Array<{
    platform: string;
    question: string;
    cited: boolean;
    correct: boolean | null;
    citedUrl: string | null;
    note: string | null;
  }>;
}

const SHAPE_LABEL: Record<string, string> = {
  per_second: "按秒",
  per_image: "按张",
  token: "tokens",
  vendor: "厂商面",
  compare: "比价",
};

export default function CitationSamplingBoard(): React.ReactElement {
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [sheet, setSheet] = useState<SheetRow[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [activeId, setActiveId] = useState<string>("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/geo/citation-checks");
    const env = (await res.json().catch(() => null)) as ApiEnvelope<{
      platforms: Platform[];
      sheet: SheetRow[];
      summary: Summary;
    }> | null;
    if (!env || env.code !== 0) {
      setMsg("加载失败");
      return;
    }
    setPlatforms(env.data.platforms);
    setSheet(env.data.sheet);
    setSummary(env.data.summary);
    setActiveId((prev) => prev || (env.data.sheet[0]?.questionId ?? ""));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const active = sheet.find((q) => q.questionId === activeId) ?? null;

  async function record(questionId: string, platform: string): Promise<void> {
    const answer = (answers[`${questionId}|${platform}`] ?? "").trim();
    if (answer === "") {
      setMsg("先把该平台的答案贴进来");
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/geo/citation-checks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ questionId, platform, answer }),
      });
      const env = (await res.json().catch(() => null)) as ApiEnvelope<{
        judge?: { reason: string; cited: boolean; correct: boolean | null };
        message: string;
      }> | null;
      if (!env || env.code !== 0) {
        setMsg(env?.message ?? "记录失败");
        return;
      }
      setMsg(`已记录:${env.data.judge?.reason ?? env.data.message}`);
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-xs text-text-2">
        <span className="font-mono text-[10px] text-text-3">[GEO · 引用抽样]</span>
        {summary !== null && (
          <>
            <span>
              近 7 日样本 <span className="text-text-1">{summary.total}</span>
            </span>
            <span>
              被引率 <span className="text-text-1">{Math.round(summary.citeRate * 100)}%</span>
            </span>
            <span>
              错引率{" "}
              <span className={summary.wrongRate > 0.05 ? "text-amber" : "text-text-1"}>
                {Math.round(summary.wrongRate * 100)}%
              </span>
            </span>
          </>
        )}
        {msg !== null && <span className="text-text-3">{msg}</span>}
      </div>

      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <div className="max-h-[70vh] overflow-y-auto rounded-md border border-line bg-panel">
          {sheet.map((q) => (
            <button
              key={q.questionId}
              type="button"
              onClick={() => setActiveId(q.questionId)}
              className={`block w-full border-b border-line/60 px-3 py-2 text-left text-[13px] ${
                q.questionId === activeId ? "bg-panel-2 text-text-1" : "text-text-2"
              }`}
            >
              <span className="mr-1.5 font-mono text-[10px] text-text-3">
                {SHAPE_LABEL[q.shape] ?? q.shape}
              </span>
              {q.question}
            </button>
          ))}
        </div>

        <div className="space-y-3">
          {active === null ? (
            <p className="text-sm text-text-3">先从左边选一道题</p>
          ) : (
            <>
              <div className="rounded-md border border-line bg-panel p-4">
                <p className="text-sm font-medium text-text-1">{active.question}</p>
                <p className="mt-1 font-mono text-[11px] text-text-3">
                  {active.anchorText ?? "无判定锚(只判被引没被引)"}
                </p>
                {active.anchors !== null && (
                  <p className="mt-1 text-[11px] text-text-3">
                    {active.anchors.basisIsFloor
                      ? "判定基准:基准档恰为全档最低价 → 答案说「最低价」不算错引"
                      : "判定基准:基准档不是全档最低价 → 答案说「起价/最低价」即口径错引"}
                  </p>
                )}
              </div>
              {platforms.map((p) => {
                const key = `${active.questionId}|${p.key}`;
                return (
                  <div key={p.key} className="rounded-md border border-line bg-panel p-4">
                    <div className="mb-2 text-[13px] font-medium text-text-1">{p.label}</div>
                    <textarea
                      value={answers[key] ?? ""}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, [key]: e.target.value }))}
                      rows={4}
                      placeholder="把该平台的回答原样贴进来(带链接最好)"
                      className="w-full rounded border border-line bg-panel-2 p-2 text-[13px] text-text-1 outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void record(active.questionId, p.key)}
                      className="mt-2 rounded border border-line px-3 py-1 text-xs text-text-1 hover:border-accent disabled:opacity-50"
                    >
                      记录
                    </button>
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>

      {summary !== null && summary.items.length > 0 && (
        <div className="rounded-md border border-line bg-panel">
          <div className="border-b border-line/60 px-4 py-2 text-sm font-semibold text-text-1">
            近 7 日抽样明细({summary.items.length})
          </div>
          <table className="w-full text-left text-[12.5px]">
            <thead>
              <tr className="text-text-3">
                <th className="px-4 py-1.5 font-normal">平台</th>
                <th className="px-4 py-1.5 font-normal">问题</th>
                <th className="px-4 py-1.5 font-normal">被引</th>
                <th className="px-4 py-1.5 font-normal">引对否</th>
                <th className="px-4 py-1.5 font-normal">说明</th>
              </tr>
            </thead>
            <tbody>
              {summary.items.map((i, idx) => (
                <tr key={`${i.platform}|${i.question}|${idx}`} className="border-t border-line/50">
                  <td className="px-4 py-1.5 text-text-2">{i.platform}</td>
                  <td className="px-4 py-1.5 text-text-2">{i.question}</td>
                  <td className="px-4 py-1.5 text-text-1">{i.cited ? "是" : "否"}</td>
                  <td
                    className={`px-4 py-1.5 ${
                      i.correct === null ? "text-text-3" : i.correct ? "text-text-1" : "text-amber"
                    }`}
                  >
                    {i.correct === null ? "—" : i.correct ? "对" : "错"}
                  </td>
                  <td className="px-4 py-1.5 text-text-3">{i.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
