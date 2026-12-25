"use client";
/**
 * AI 答案卡(K2 批③,arch/04 §3.4;原型 site-search .ai-card):
 * fetch + getReader 手解 SSE——禁 EventSource(自动重连会对同一问题重复计费)。
 * 事件流 meta→delta*→done;unavailable 任意时刻整体不渲染(前台无感)。
 * done 广播 search:answer-done(detail.durationMs)供 GenTime 填「生成 X.Xs」;
 * 角标 [n] 锚跳引用列表,站内引用为内链、电报/repo 外链新窗。
 * K2.5:追问 chips 与「继续深挖」改派发 search:agent-ask 唤起 Drawer
 * (chips 直发,深挖仅预填输入框;原整页导航 Link 因换参不刷新已弃)。
 */
import { useEffect, useRef, useState } from "react";

import AnswerMarkdown from "@/components/site/search/AnswerMarkdown";
import { parseSseBlocks, type AnswerCite } from "@/lib/search/answer-protocol";

type Phase = "hidden" | "streaming" | "done";

const KIND_LABEL: Record<AnswerCite["kind"], string> = {
  "feed-text": "电报",
  "feed-video": "短视频解读",
  post: "博主文章",
  repo: "项目",
  pricing: "牌价",
};

/** 外链 kind(电报/repo 原样新窗;post/pricing 为站内内链) */
function isExternal(kind: AnswerCite["kind"]): boolean {
  return kind !== "post" && kind !== "pricing";
}

/** 唤起 Drawer:detail.send=true 直发问题,false 仅预填输入框 */
export function dispatchAgentAsk(question: string, send: boolean): void {
  window.dispatchEvent(new CustomEvent("search:agent-ask", { detail: { question, send } }));
}

export default function AnswerCard({ q }: { q: string }): React.ReactElement | null {
  const [phase, setPhase] = useState<Phase>("hidden");
  const [meta, setMeta] = useState<{
    total: number;
    noHits: boolean;
    generatedAt: string;
  } | null>(null);
  const [cites, setCites] = useState<AnswerCite[]>([]);
  const [text, setText] = useState("");
  const [followUps, setFollowUps] = useState<string[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (q === "") return undefined;
    const abort = new AbortController();
    abortRef.current = abort;
    let buf = "";
    (async (): Promise<void> => {
      try {
        const res = await fetch(`/api/search/answer/?q=${encodeURIComponent(q)}`, {
          signal: abort.signal,
        });
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const parsed = parseSseBlocks(buf);
          buf = parsed.rest;
          let stop = false;
          for (const ev of parsed.events) {
            if (ev.type === "meta") {
              setMeta({ total: ev.total, noHits: ev.noHits, generatedAt: ev.generatedAt });
              setCites(ev.cites);
              setPhase("streaming");
            } else if (ev.type === "delta") {
              setText((t) => t + ev.text);
            } else if (ev.type === "done") {
              setFollowUps(ev.followUps);
              setPhase("done");
              window.dispatchEvent(
                new CustomEvent("search:answer-done", { detail: { durationMs: ev.durationMs } }),
              );
              stop = true; // 服务端随即关流,提前收工不再读
            } else {
              setPhase("hidden"); // unavailable:前台无感
              stop = true;
            }
          }
          if (stop) break;
        }
      } catch {
        /* 客户端 abort / 网络中断:静默保持现状 */
      }
    })();
    return () => abort.abort();
  }, [q]);

  if (phase === "hidden") return null;
  const feedText = cites.filter((c) => c.kind === "feed-text").length;
  const feedVideo = cites.filter((c) => c.kind === "feed-video").length;
  return (
    <div className="mb-[30px] rounded-lg border border-accent/35 bg-panel px-6 py-[22px] md:px-[26px]">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-accent/35 bg-accent-dim px-3 py-0.5 font-mono text-[11.5px] text-accent-hover">
          <svg className="ic ic-sm" aria-hidden="true">
            <use href="#i-robot" />
          </svg>
          AI 回答
        </span>
        {meta ? (
          <span className="font-mono text-[11.5px] text-text-3">
            {meta.noHits ? (
              <>
                站内无命中 · <b className="text-green-hi">AI 直接作答</b> · {meta.generatedAt} 生成
              </>
            ) : (
              <>
                基于站内 <b className="text-text-2">{meta.total}</b> 条内容(文字 {feedText} ·
                短视频解读 {feedVideo})· {meta.generatedAt} 生成
              </>
            )}
          </span>
        ) : null}
      </div>

      <div className="text-[14.5px] leading-[1.85] text-text-1">
        {text !== "" ? (
          <AnswerMarkdown text={text} />
        ) : (
          <span className="text-text-3">正在生成…</span>
        )}
        {phase === "streaming" ? (
          <span className="ml-0.5 inline-block h-[1em] w-[7px] translate-y-[2px] animate-pulse bg-green-hi" />
        ) : null}
      </div>

      {cites.length > 0 ? (
        <div className="mt-3.5 border-t border-dashed border-line pt-3 font-mono text-xs text-text-3">
          <p>引用来源:</p>
          {/* 逐条成行(M70):条目多时纵向扫读;id 留在 <a> 上,正文 [n] 锚点跳转依赖它 */}
          <ol className="mt-1 list-none space-y-1 pl-0 leading-[1.8]">
            {cites.map((c) => (
              <li key={c.n} className="min-w-0">
                <a
                  id={`cite-${c.n}`}
                  href={c.href}
                  {...(isExternal(c.kind) ? { target: "_blank", rel: "noopener nofollow" } : {})}
                  className="break-words border-b border-dashed border-line text-text-2 hover:border-accent-hover hover:text-accent-hover"
                >
                  [{c.n}] {KIND_LABEL[c.kind]} · {c.title}
                </a>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {phase === "done" && followUps.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[12.5px] text-text-3">
          追问:
          {followUps.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => dispatchAgentAsk(f, true)}
              className="cursor-pointer rounded-full border border-line bg-panel-2 px-3 py-[3px] font-mono text-xs text-text-2 hover:border-line-hover hover:text-text-1"
            >
              {f}
            </button>
          ))}
        </div>
      ) : null}

      {phase === "done" ? (
        <div className="mt-3 flex items-center justify-between font-mono text-[11px] text-text-3">
          <span>
            <svg className="ic ic-sm" aria-hidden="true">
              <use href="#i-robot" />
            </svg>{" "}
            AI 生成,可能存在错误
            {meta?.noHits
              ? ";站内无命中,以下为通用回答、无站内来源"
              : ";角标 [n] 可溯源到站内原文,点击即跳转"}
          </span>
          {/* K2.5:深挖入口——仅唤起 Drawer 预填,不自动消耗会话配额 */}
          <button
            type="button"
            onClick={() => dispatchAgentAsk(`就「${q}」继续深挖:对比/展开/归纳站内相关内容`, false)}
            className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded border border-line px-2 py-1 text-text-2 hover:border-accent/40 hover:text-accent-hover"
          >
            继续深挖
            <svg className="ic ic-sm" aria-hidden="true">
              <use href="#i-export" />
            </svg>
          </button>
        </div>
      ) : null}
    </div>
  );
}
