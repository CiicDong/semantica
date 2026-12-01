import { useState, useEffect, useMemo, useRef } from "react";
import { ArrowLeft, ArrowRight, BookOpen, Info, Scale, Search } from "lucide-react";

interface DecisionSummary {
  decision_id: string;
  category?: string;
  outcome?: string;
}

const CATEGORY_LABELS: Record<string, string> = {
  approval: "审批",
  containment: "风险处置",
  decision: "决策",
  detection: "风险检测",
  diagnosis_assessment: "诊断评估",
  escalation: "升级处理",
  fraud_check: "风险核验",
  fraud_screening: "欺诈筛查",
  loan_approval: "贷款审批",
  loan_application: "贷款申请",
  lending: "信贷",
  manual_review: "人工复核",
  patch_priority: "修复优先级",
  payment_review: "付款审核",
  refund_approval: "退款审批",
  refund_review: "退款复核",
  risk_check: "风险核验",
  stress_test: "压力测试",
  threat_classification: "威胁分类",
  treatment_modification: "治疗调整",
};

function normalizeCode(value: string) {
  return value.trim().toLowerCase().replace(/[ -]+/g, "_");
}

function translateCategory(category: string) {
  return CATEGORY_LABELS[normalizeCode(category)] ?? category;
}

function translateOutcome(outcome: string) {
  const value = normalizeCode(outcome);
  if (value.includes("approv") || value.includes("accept")) return "已批准";
  if (value.includes("reject") || value.includes("denied") || value.includes("fail")) return "已拒绝";
  if (value.includes("defer")) return "已延期";
  if (value.includes("pending") || value.includes("review")) return "待复核";
  return outcome;
}

function translateNodeType(type: string) {
  const nodeType = normalizeCode(type);
  if (nodeType === "decision") return "决策";
  if (nodeType === "event") return "事件";
  if (nodeType === "entity") return "实体";
  if (nodeType === "action") return "操作";
  return type;
}

function translateRelationship(relationship: string) {
  const value = normalizeCode(relationship);
  if (value === "caused" || value === "causes" || value === "caused_by") return "引发了后续决策";
  if (value === "influenced" || value === "influences") return "影响了后续决策";
  if (value === "precedent_for" || value === "precedes") return "为后续决策提供依据";
  return relationship;
}

function outcomeColor(outcome: string) {
  const o = normalizeCode(outcome);
  if (o.includes("approv") || o.includes("accept")) return { color: "#6ee7b7", bg: "var(--ws-green-soft)", border: "rgba(76,195,138,0.3)" };
  if (o.includes("reject") || o.includes("denied") || o.includes("fail"))  return { color: "#fca5a5", bg: "var(--ws-red-soft)",   border: "rgba(255,123,114,0.3)" };
  if (o.includes("defer") || o.includes("pending") || o.includes("review")) return { color: "#fbbf24", bg: "var(--ws-amber-soft)", border: "rgba(242,182,109,0.3)" };
  return { color: "var(--ws-text-muted)", bg: "rgba(255,255,255,0.04)", border: "rgba(255,255,255,0.1)" };
}

function OutcomeBadge({ outcome }: { outcome: string }) {
  const c = outcomeColor(outcome);
  return (
    <span style={{ display: "inline-block", padding: "2px 8px", borderRadius: 999, fontSize: 10, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", color: c.color, background: c.bg, border: `1px solid ${c.border}` }}>
      {translateOutcome(outcome) || "未知"}
    </span>
  );
}

interface ChainStep {
  id: string;
  relationship: string;
  content?: string;
  type?: string;
  [key: string]: unknown;
}

const EXAMPLE_DECISIONS: DecisionSummary[] = [
  { decision_id: "示例-退款-风险核验", category: "risk_check", outcome: "approved" },
  { decision_id: "示例-退款-人工复核", category: "manual_review", outcome: "approved" },
  { decision_id: "示例-退款-审批通过", category: "refund_approval", outcome: "approved" },
];

const EXAMPLE_CHAIN: ChainStep[] = [
  {
    id: EXAMPLE_DECISIONS[0].decision_id,
    relationship: "",
    type: "decision",
    content: "系统核验退款申请，未发现异常。",
  },
  {
    id: EXAMPLE_DECISIONS[1].decision_id,
    relationship: "CAUSED",
    type: "decision",
    content: "客服根据退款政策复核订单与付款记录。",
  },
  {
    id: EXAMPLE_DECISIONS[2].decision_id,
    relationship: "CAUSED",
    type: "decision",
    content: "复核通过，退款申请获批。",
  },
];

const NODE_ACCENTS = ["#4aa3ff","#4cc38a","#f2b66d","#c084fc","#ff7b72","#38bdf8","#a78bfa"];

function ChainNode({ step, index }: { step: ChainStep; index: number }) {
  const accent = NODE_ACCENTS[index % NODE_ACCENTS.length];
  return (
    <div style={{ padding: "14px 16px", borderRadius: "var(--ws-radius)", background: "var(--ws-surface)", border: `1px solid ${accent}28`, borderLeft: `3px solid ${accent}`, position: "relative" }}>
      {step.type && (
        <div style={{ fontFamily: "monospace", fontSize: 10, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: accent, marginBottom: 5 }}>
          {translateNodeType(step.type)}
        </div>
      )}
      <div style={{ color: "var(--ws-text)", fontSize: 13, fontWeight: 600 }}>{step.content || step.id}</div>
      {step.id && step.id !== step.content && (
        <div style={{ fontFamily: "monospace", fontSize: 10, color: "var(--ws-text-dim)", marginTop: 3 }}>{step.id}</div>
      )}
    </div>
  );
}

function RelEdge({ label }: { label: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 0, padding: "2px 0" }}>
      <div style={{ width: 2, height: 10, background: "var(--ws-border)" }} />
      <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "3px 10px", borderRadius: 999, background: "var(--ws-accent-soft)", border: "1px solid var(--ws-border-strong)", maxWidth: 260 }}>
        <ArrowRight size={10} color="var(--ws-accent)" />
        <span style={{ fontSize: 10, fontWeight: 700, color: "var(--ws-accent)", letterSpacing: "0.06em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{translateRelationship(label)}</span>
      </div>
      <div style={{ width: 2, height: 10, background: "var(--ws-border)" }} />
    </div>
  );
}

function CausalFlow({ chain, loading }: { chain: ChainStep[]; loading: boolean }) {
  if (loading) return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {[1,2,3].map((i) => <div key={i} className="ws-skeleton" style={{ height: 68 }} />)}
    </div>
  );
  if (!chain.length) return (
    <div className="ws-empty">
      <div className="ws-empty-icon"><Info size={28} /></div>
      <div className="ws-empty-title">暂无关联记录</div>
      <div className="ws-empty-body">尚未找到与此决策关联的前后步骤。</div>
    </div>
  );
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      {chain.map((step, i) => (
        <div key={`${step.id}-${i}`}>
          <ChainNode step={step} index={i} />
          {i < chain.length - 1 && <RelEdge label={chain[i + 1]?.relationship || "→"} />}
        </div>
      ))}
    </div>
  );
}

export function DecisionWorkspace() {
  const [decisions, setDecisions] = useState<DecisionSummary[]>([]);
  const [selected, setSelected] = useState<DecisionSummary | null>(null);
  const [chain, setChain] = useState<ChainStep[]>([]);
  const [chainLoading, setChainLoading] = useState(false);
  const [listLoading, setListLoading] = useState(true);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [isExampleView, setIsExampleView] = useState(false);

  // Tracks the active chain request so stale responses from rapid selections are ignored.
  const chainCtrlRef = useRef<AbortController | null>(null);
  const isExampleViewRef = useRef(false);
  const liveErrorRef = useRef("");

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/decisions", { signal: ctrl.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(`加载决策失败（HTTP ${r.status}）。`);
        const data = await r.json();
        if (r.status === 207) {
          liveErrorRef.current = "部分决策记录加载成功，显示内容可能不完整。";
          if (!isExampleViewRef.current) setError(liveErrorRef.current);
        }
        return data;
      })
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setDecisions(data);
        if (!isExampleViewRef.current && data.length > 0) void loadChain(data[0]);
      })
      .catch((e) => {
        if (e?.name !== "AbortError") {
          liveErrorRef.current = e instanceof Error && e.message.startsWith("加载决策失败")
            ? e.message
            : "加载决策失败，请检查服务连接后重试。";
          if (!isExampleViewRef.current) setError(liveErrorRef.current);
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setListLoading(false);
      });
    return () => ctrl.abort();
  }, []);

  // Cancel any in-flight chain request when the workspace unmounts.
  useEffect(() => () => { chainCtrlRef.current?.abort(); }, []);

  async function loadChain(d: DecisionSummary) {
    chainCtrlRef.current?.abort();
    const ctrl = new AbortController();
    chainCtrlRef.current = ctrl;

    setSelected(d);
    setChainLoading(true);
    setChain([]);
    setError("");
    try {
      const res = await fetch(`/api/decisions/${encodeURIComponent(d.decision_id)}/chain`, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`加载决策关联链失败（HTTP ${res.status}）。`);
      const data = await res.json();
      if (res.status === 207 && !ctrl.signal.aborted) {
        setError("决策记录已加载，但部分关联步骤可能缺失。");
      }
      if (!ctrl.signal.aborted) setChain(data.chain || []);
    } catch (e) {
      if (e instanceof Error && e.name !== "AbortError") {
        setError(e.message.startsWith("加载决策关联链失败")
          ? e.message
          : "加载决策关联链失败，请检查服务连接后重试。");
      }
    } finally {
      if (!ctrl.signal.aborted) setChainLoading(false);
    }
  }

  function showExample() {
    chainCtrlRef.current?.abort();
    isExampleViewRef.current = true;
    setIsExampleView(true);
    setFilter("");
    setError("");
    setSelected(EXAMPLE_DECISIONS[2]);
    setChain(EXAMPLE_CHAIN);
    setChainLoading(false);
  }

  function showLiveDecisions() {
    chainCtrlRef.current?.abort();
    isExampleViewRef.current = false;
    setIsExampleView(false);
    setFilter("");
    setError(liveErrorRef.current);
    setSelected(null);
    setChain([]);
    setChainLoading(false);
    if (decisions.length > 0) void loadChain(decisions[0]);
  }

  const displayedDecisions = isExampleView ? EXAMPLE_DECISIONS : decisions;
  const filtered = useMemo(() => {
    const q = filter.toLowerCase().trim();
    if (!q) return displayedDecisions;
    return displayedDecisions.filter((d) =>
      d.decision_id.toLowerCase().includes(q) ||
      (d.category ?? "").toLowerCase().includes(q) ||
      translateCategory(d.category ?? "").toLowerCase().includes(q) ||
      (d.outcome ?? "").toLowerCase().includes(q) ||
      translateOutcome(d.outcome ?? "").toLowerCase().includes(q)
    );
  }, [displayedDecisions, filter]);

  return (
    <div className="ws-page" style={{ flexDirection: "row" }}>
      {/* ── Sidebar list ── */}
      <div className="ws-sidebar" style={{ width: 290 }}>
        <div className="ws-sidebar-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <div style={{ width: 30, height: 30, borderRadius: 9, background: "var(--ws-accent-soft)", border: "1px solid var(--ws-border-strong)", display: "grid", placeItems: "center", color: "var(--ws-accent)", flexShrink: 0 }}>
              <Scale size={15} />
            </div>
            <div style={{ color: "var(--ws-text)", fontSize: 14, fontWeight: 700 }}>{isExampleView ? "退款审批示例" : "决策记录"}</div>
            {displayedDecisions.length > 0 && (!listLoading || isExampleView) && (
              <span className="ws-pill ws-pill--mono" style={{ marginLeft: "auto" }}>{displayedDecisions.length}</span>
            )}
          </div>
          <button
            className="ws-btn ws-btn--ghost"
            type="button"
            onClick={isExampleView ? showLiveDecisions : showExample}
            style={{ width: "100%", justifyContent: "center", marginBottom: 12 }}
          >
            {isExampleView ? <ArrowLeft size={14} /> : <BookOpen size={14} />}
            {isExampleView ? "返回实际决策" : "查看退款审批示例"}
          </button>
          <div style={{ position: "relative" }}>
            <Search size={12} color="var(--ws-text-dim)" style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} />
            <input
              className="ws-input"
              type="text"
              placeholder="搜索编号、类别或结果…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              style={{ paddingLeft: 30, fontSize: 12 }}
            />
          </div>
        </div>

        <div className="ws-sidebar-body">
          {listLoading && !isExampleView ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {[1,2,3,4,5].map((i) => <div key={i} className="ws-skeleton" style={{ height: 58 }} />)}
            </div>
          ) : filtered.length === 0 ? (
            <div className="ws-empty" style={{ padding: "28px 12px" }}>
              <div className="ws-empty-title">{displayedDecisions.length === 0 ? "当前图谱中暂无决策记录" : "没有找到匹配的记录"}</div>
              <div className="ws-empty-body">{displayedDecisions.length === 0 ? "可查看退款审批示例，了解决策关联链的展示方式。" : "请尝试其他搜索词。"}</div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {filtered.map((d) => {
                const active = selected?.decision_id === d.decision_id;
                return (
                  <button
                    key={d.decision_id}
                    className={`ws-list-item${active ? " ws-list-item--active" : ""}`}
                    onClick={() => {
                      if (!isExampleView) {
                        void loadChain(d);
                        return;
                      }

                      const exampleIndex = EXAMPLE_DECISIONS.findIndex((item) => item.decision_id === d.decision_id);
                      chainCtrlRef.current?.abort();
                      setSelected(d);
                      setChain(EXAMPLE_CHAIN.slice(0, exampleIndex + 1));
                      setChainLoading(false);
                      setError("");
                    }}
                  >
                    <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 5, color: active ? "#e8f6ff" : "var(--ws-text)" }}>
                      {d.decision_id}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                      {d.category && <span style={{ fontSize: 10, color: "var(--ws-text-dim)" }}>{translateCategory(d.category)}</span>}
                      {d.outcome && <OutcomeBadge outcome={d.outcome} />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* ── Detail pane ── */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", position: "relative" }}>
        <div style={{ position: "absolute", inset: 0, background: "radial-gradient(ellipse 60% 40% at 70% 20%, rgba(74,163,255,0.04), transparent 55%)", pointerEvents: "none" }} />

        {error ? (
          <div style={{ padding: 12, borderRadius: 14, color: "#ffb4c2", background: "rgba(255,157,175,0.1)", border: "1px solid rgba(255,157,175,0.18)", margin: "16px 16px 0 16px", zIndex: 2, position: "relative" }}>
            {error}
          </div>
        ) : null}

        {selected ? (
          <div className="ws-scroll ws-padded ws-animate-in" style={{ position: "relative", zIndex: 1 }}>
            {/* Decision header */}
            <div style={{ marginBottom: 28 }}>
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
                <div>
                  <div className="ws-eyebrow" style={{ marginBottom: 6 }}>{isExampleView ? "退款审批示例" : "决策记录"}</div>
                  <h2 className="ws-title">{selected.decision_id}</h2>
                </div>
                {selected.outcome && <OutcomeBadge outcome={selected.outcome} />}
              </div>
              {selected.category && (
                <span className="ws-pill ws-pill--mono">{translateCategory(selected.category)}</span>
              )}
            </div>

            {isExampleView && (
              <div className="ws-pill ws-pill--amber" style={{ marginBottom: 16 }}>
                演示数据，仅用于查看，不会写入图谱
              </div>
            )}

            {/* Chain section */}
            <div className="ws-card" style={{ padding: 22 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 20 }}>
                <div style={{ width: 8, height: 8, borderRadius: 999, background: "linear-gradient(135deg, var(--ws-accent), var(--ws-amber))", boxShadow: "0 0 10px rgba(74,163,255,0.4)" }} />
                <div style={{ color: "var(--ws-text)", fontSize: 14, fontWeight: 700 }}>决策关联链</div>
                {chain.length > 0 && !chainLoading && (
                  <span className="ws-pill ws-pill--accent" style={{ marginLeft: "auto" }}>{chain.length} 步</span>
                )}
              </div>
              <CausalFlow chain={chain} loading={chainLoading} />
            </div>
          </div>
        ) : (
          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", position: "relative", zIndex: 1 }}>
            <div className="ws-empty">
              <div className="ws-empty-icon"><Scale size={32} /></div>
              <div className="ws-empty-title">尚未选择决策</div>
              <div className="ws-empty-body">从左侧列表选择一条决策，查看它关联的前后步骤。</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
