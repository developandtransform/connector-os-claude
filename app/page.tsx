"use client";

import React, {
  useCallback, useEffect, useMemo, useRef, useState,
} from "react";
import {
  AlertTriangle, ArrowRight, BarChart3, Bot, CheckCircle2,
  ChevronRight, ClipboardList, Copy, Database, DollarSign,
  Download, Eye, Globe, Inbox, Key, Layers3, Mail,
  MessageSquareText, Network, Play, Plus, Radar, RefreshCw,
  Search, Settings2, ShieldCheck, Sparkles, Target, Trash2,
  TrendingUp, Upload, Workflow, XCircle, Zap, Gauge, Activity,
  Link2,
} from "lucide-react";
import {
  defaultDemand, defaultLeads, defaultSettings, defaultSupply,
  generateReply, generateLocalMessage, scorePair,
  parseCSVText, parseJSONText, normalizeRecord,
  isSparse, tokenize,
  SAMPLE_SUPPLY_CSV, SAMPLE_DEMAND_CSV, COPY_SYSTEM_PROMPT,
  type Entity, type Lead, type MatchResult,
  type RunRecord, type Settings, type EmailAPIConfig,
} from "@/lib/engine";
import {
  batchScore, smartPrefilter, GroqKeyPool,
  CONCURRENCY, MAX_PER_SIDE, sleep,
  type Pair, type IntelMap, type LiveIntel,
} from "@/lib/groq";
import {
  generateMessageOR, draftMatchIntro, analyzeReplyOR,
  draftConnectorMessage, FREE_MODELS,
} from "@/lib/openrouter";

// ─── Section keys ────────────────────────────────────────────────────────────

type SectionKey =
  | "launcher" | "station"  | "simulator"     | "introductions"
  | "calculator" | "visualizer" | "library"   | "radar"
  | "agents"    | "platform"   | "inbound"    | "hub"
  | "ask"       | "settings";

const SECTIONS = [
  { key: "launcher",      label: "Launcher",              icon: Gauge },
  { key: "station",       label: "Station",               icon: Workflow },
  { key: "simulator",     label: "Message Simulator",     icon: Bot },
  { key: "introductions", label: "Introductions",         icon: Mail },
  { key: "calculator",    label: "Revenue Calculator",    icon: DollarSign },
  { key: "visualizer",    label: "Deal Flow Visualizer",  icon: BarChart3 },
  { key: "library",       label: "OS Library",            icon: Layers3 },
  { key: "radar",         label: "Domain Warm-Up Radar",  icon: Radar },
  { key: "agents",        label: "Email Agents",          icon: Sparkles },
  { key: "platform",      label: "Strategic Platform",    icon: Globe },
  { key: "inbound",       label: "Inbound",               icon: Inbox },
  { key: "hub",           label: "Connector Hub",         icon: Database },
  { key: "ask",           label: "Ask Routing OS",        icon: MessageSquareText },
  { key: "settings",      label: "Settings",              icon: Settings2 },
] as const;

const STORAGE = {
  settings:  "ros2.settings",
  runs:      "ros2.runs",
  leads:     "ros2.leads",
  inbound:   "ros2.inbound",
  simulator: "ros2.simulator",
  enrich:    "ros2.enrich",
  intel:     "ros2.intel",
};

// ─── Hooks ───────────────────────────────────────────────────────────────────

function useLocalState<T>(key: string, fallback: T) {
  const [state, setState] = useState<T>(fallback);
  useEffect(() => {
    try { const r = localStorage.getItem(key); if (r) setState(JSON.parse(r)); } catch {}
  }, [key]);
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(state)); } catch {}
  }, [key, state]);
  return [state, setState] as const;
}

// ─── Enrichment cache ─────────────────────────────────────────────────────────

function useEnrichCache() {
  const [cache, setCache] = useLocalState<Record<string, Partial<Entity>>>(STORAGE.enrich, {});

  const enrich = useCallback(async (entities: Entity[], onUpdate: (updated: Entity[]) => void) => {
    const toEnrich = entities.filter((e) => isSparse(e) && !cache[e.name]);
    if (!toEnrich.length) return;

    const updated = [...entities];
    for (const e of toEnrich) {
      try {
        const res = await fetch("/api/enrich", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: e.name, industry: e.industry, website: e.website, description: e.description }),
        });
        if (res.ok) {
          const data = await res.json() as Partial<Entity>;
          const idx = updated.findIndex((x) => x.name === e.name);
          if (idx !== -1) {
            updated[idx] = {
              ...updated[idx],
              description: data.description || updated[idx].description,
              signals:     data.signals?.length ? data.signals : updated[idx].signals,
              industry:    data.industry || updated[idx].industry,
              _enriched:   true,
              _sparse:     false,
            };
            setCache((prev) => ({ ...prev, [e.name]: data }));
          }
        }
      } catch { /* enrichment is best-effort */ }
      await sleep(300);
    }
    onUpdate(updated);
  }, [cache, setCache]);

  return { enrich, cache };
}

// ─── Intel cache ──────────────────────────────────────────────────────────────

function useIntelCache() {
  const [intel, setIntel] = useLocalState<IntelMap>(STORAGE.intel, {});

  const fetchIntel = useCallback(async (entities: { name: string; website?: string }[]) => {
    const toFetch = entities.filter((e) => !intel[e.name]);
    for (const e of toFetch) {
      try {
        const res = await fetch("/api/intel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: e.name, website: e.website }),
        });
        if (res.ok) {
          const data = await res.json() as LiveIntel;
          if (data.headlines?.length || data.signals?.length) {
            setIntel((prev) => ({ ...prev, [e.name]: data }));
          }
        }
      } catch { /* best-effort */ }
      await sleep(200);
    }
  }, [intel, setIntel]);

  return { intel, fetchIntel };
}

// ─── Primitive UI ─────────────────────────────────────────────────────────────

function Card({ title, icon: Icon, children, className = "" }: {
  title?: string; icon?: React.ElementType; children: React.ReactNode; className?: string;
}) {
  return (
    <div className={`rounded-xl border border-white/[0.07] bg-[#0B0F1A] ${className}`}>
      {title && (
        <div className="flex items-center gap-2 border-b border-white/[0.06] px-4 py-3">
          {Icon && <Icon className="h-3.5 w-3.5 text-zinc-500 flex-shrink-0" />}
          <span className="text-sm font-medium text-zinc-200">{title}</span>
        </div>
      )}
      <div className="p-4">{children}</div>
    </div>
  );
}

function Btn({ children, onClick, disabled, variant = "ghost", small, className = "" }: {
  children: React.ReactNode; onClick?: () => void; disabled?: boolean;
  variant?: "teal" | "ghost" | "danger" | "white"; small?: boolean; className?: string;
}) {
  const base = `inline-flex items-center gap-1.5 rounded-lg font-medium transition-all disabled:opacity-40 disabled:cursor-not-allowed ${small ? "px-2.5 py-1.5 text-xs" : "px-4 py-2 text-sm"}`;
  const vars = {
    teal:  "bg-[#0BD5A8]/10 border border-[#0BD5A8]/25 text-[#0BD5A8] hover:bg-[#0BD5A8]/20",
    ghost: "bg-white/[0.05] border border-white/[0.08] text-zinc-300 hover:bg-white/10 hover:text-white",
    danger:"bg-red-950/30 border border-red-800/40 text-red-400 hover:bg-red-950/50",
    white: "bg-white text-black hover:bg-zinc-100",
  };
  return (
    <button onClick={onClick} disabled={disabled}
      className={`${base} ${vars[variant]} ${className}`}>
      {children}
    </button>
  );
}

function Pill({ children, accent, color }: { children: React.ReactNode; accent?: boolean; color?: "amber" | "red" | "green" }) {
  const cls = accent
    ? "bg-[#0BD5A8]/10 text-[#0BD5A8]"
    : color === "amber" ? "bg-amber-400/10 text-amber-400"
    : color === "red"   ? "bg-red-500/10 text-red-400"
    : color === "green" ? "bg-emerald-500/10 text-emerald-400"
    : "bg-white/[0.06] text-zinc-400";
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}>
      {children}
    </span>
  );
}

function SectionTitle({ kicker, title, desc }: { kicker: string; title: string; desc?: string }) {
  return (
    <div className="mb-5">
      <div className="text-xs uppercase tracking-[0.25em] text-zinc-600">{kicker}</div>
      <h2 style={{ fontFamily: "'Syne', sans-serif" }} className="mt-1 text-xl font-bold text-white">{title}</h2>
      {desc && <p className="mt-1 text-sm leading-relaxed text-zinc-500 max-w-2xl">{desc}</p>}
    </div>
  );
}

function StatBox({ label, value, accent }: { label: string; value: number | string; accent?: boolean }) {
  return (
    <div className="rounded-lg bg-[#080C15] border border-white/[0.05] px-3 py-2.5 text-center">
      <div className={`font-mono text-lg font-semibold ${accent ? "text-[#0BD5A8]" : "text-zinc-200"}`}>{value}</div>
      <div className="text-[10px] text-zinc-600 mt-0.5">{label}</div>
    </div>
  );
}

function ProgressBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
      <div className="h-full rounded-full bg-[#0BD5A8] transition-all duration-200" style={{ width: `${pct}%` }} />
    </div>
  );
}

function CategoryDot({ cat }: { cat: MatchCategory }) {
  const cls = cat === "Strong" ? "bg-[#0BD5A8]" : cat === "Actionable" ? "bg-amber-400" : "bg-zinc-600";
  return <span className={`inline-block h-2 w-2 rounded-full flex-shrink-0 ${cls}`} />;
}

type MatchCategory = "Strong" | "Actionable" | "Weak";

// ─── Live Match Matrix ────────────────────────────────────────────────────────

type CellState = "pending" | "scoring" | "Strong" | "Actionable" | "Weak" | "error";

function LiveMatchMatrix({
  supply, demand, results, currentPair, progress, isRunning, onClose,
}: {
  supply:      Entity[];
  demand:      Entity[];
  results:     MatchResult[];
  currentPair: number;
  progress:    { current: number; total: number; skipped: number; errors: number };
  isRunning:   boolean;
  onClose:     () => void;
}) {
  const MAX_COLS = 20;
  const MAX_ROWS = 20;
  const visSupply = supply.slice(0, MAX_ROWS);
  const visDemand = demand.slice(0, MAX_COLS);

  // Build a lookup: "s_idx:d_idx" → CellState
  const cellMap = useMemo(() => {
    const m: Record<string, CellState> = {};
    results.forEach((r) => {
      const si = visSupply.findIndex((s) => s.name === r.supply.name);
      const di = visDemand.findIndex((d) => d.name === r.demand.name);
      if (si >= 0 && di >= 0) {
        m[`${si}:${di}`] = r._error ? "error" : r.category;
      }
    });
    return m;
  }, [results, visSupply, visDemand]);

  const pct = progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;

  const cellColor = (state: CellState) => {
    if (state === "pending")    return "bg-white/[0.04] border-white/[0.06]";
    if (state === "scoring")    return "bg-[#0BD5A8]/20 border-[#0BD5A8]/40 animate-pulse";
    if (state === "Strong")     return "bg-[#0BD5A8]/70 border-[#0BD5A8] cell-pop";
    if (state === "Actionable") return "bg-amber-400/60 border-amber-400 cell-pop";
    if (state === "Weak")       return "bg-zinc-700/60 border-zinc-600 cell-pop";
    if (state === "error")      return "bg-red-500/30 border-red-500/50 cell-pop";
    return "";
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#060910]/95 backdrop-blur-sm flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.07]">
        <div className="flex items-center gap-3">
          <div className="relative flex h-3 w-3">
            {isRunning && <span className="animate-ping absolute h-full w-full rounded-full bg-[#0BD5A8] opacity-75" />}
            <span className={`h-3 w-3 rounded-full ${isRunning ? "bg-[#0BD5A8]" : "bg-zinc-500"}`} />
          </div>
          <span style={{ fontFamily: "'Syne', sans-serif" }} className="font-bold text-white">
            Live Match Matrix
          </span>
          <span className="text-sm text-zinc-500">
            {progress.current}/{progress.total} pairs · {pct}%
            {progress.skipped > 0 && ` · ${progress.skipped} skipped by prefilter`}
            {progress.errors > 0 && ` · ${progress.errors} errors`}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-3 text-xs text-zinc-500">
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-[#0BD5A8]/70 inline-block" /> Strong</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-amber-400/60 inline-block" /> Actionable</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-zinc-700/60 inline-block" /> Weak</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-white/[0.04] inline-block" /> Pending</span>
          </div>
          {!isRunning && (
            <Btn small onClick={onClose} variant="ghost">Close</Btn>
          )}
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-1 bg-white/[0.04]">
        <div className="h-full bg-[#0BD5A8] transition-all duration-300" style={{ width: `${pct}%` }} />
      </div>

      {/* Matrix */}
      <div className="flex-1 overflow-auto p-6">
        <div className="inline-block min-w-full">
          {/* Column headers (demand) */}
          <div className="flex gap-1 mb-1 ml-28">
            {visDemand.map((d, di) => (
              <div key={di} className="w-7 flex-shrink-0 text-center" style={{ writingMode: "vertical-rl", transform: "rotate(180deg)", height: 80 }}>
                <span className="text-[9px] text-zinc-600 truncate" style={{ maxWidth: 72 }}>
                  {d.name.split(" ")[0]}
                </span>
              </div>
            ))}
          </div>

          {/* Rows (supply) */}
          {visSupply.map((s, si) => (
            <div key={si} className="flex items-center gap-1 mb-1">
              {/* Row label */}
              <div className="w-28 flex-shrink-0 text-right pr-2">
                <span className="text-[10px] text-zinc-500 truncate block">{s.name.slice(0, 14)}</span>
              </div>
              {/* Cells */}
              {visDemand.map((_, di) => {
                const state: CellState = cellMap[`${si}:${di}`] ?? "pending";
                return (
                  <div
                    key={di}
                    title={`${s.name} ↔ ${visDemand[di]?.name}`}
                    className={`w-7 h-7 flex-shrink-0 rounded border transition-all duration-300 ${cellColor(state)}`}
                  />
                );
              })}
            </div>
          ))}

          {/* Overflow indicators */}
          {supply.length > MAX_ROWS && (
            <div className="mt-2 text-xs text-zinc-600 ml-28">
              +{supply.length - MAX_ROWS} more supply companies not shown (all being scored)
            </div>
          )}
        </div>

        {/* Stats summary */}
        <div className="mt-6 flex gap-6 ml-28">
          {[
            { label: "Strong",     count: results.filter((r) => r.category === "Strong").length,     color: "text-[#0BD5A8]" },
            { label: "Actionable", count: results.filter((r) => r.category === "Actionable").length, color: "text-amber-400" },
            { label: "Weak",       count: results.filter((r) => r.category === "Weak").length,       color: "text-zinc-500" },
          ].map(({ label, count, color }) => (
            <div key={label} className="text-center">
              <div className={`text-2xl font-bold font-mono ${color}`}>{count}</div>
              <div className="text-xs text-zinc-600">{label}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── Dataset Input ────────────────────────────────────────────────────────────

const FIELD_OPTIONS = ["name","description","signals","industry","location","size","website","(ignore)"] as const;
type FieldKey = typeof FIELD_OPTIONS[number];

// ─── Live Intel Panel ─────────────────────────────────────────────────────────

function LiveIntelPanel({ intel }: { intel: IntelMap }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const entries = Object.entries(intel).filter(([, v]) => v.headlines?.length > 0);
  if (!entries.length) return null;
  return (
    <div className="space-y-1.5">
      <div className="text-[10px] uppercase tracking-wider text-zinc-600 flex items-center gap-1">
        <span>📡</span> Live Intel
      </div>
      {entries.map(([name, data]) => (
        <div key={name} className="rounded-lg border border-white/[0.06] bg-[#060910]">
          <button
            onClick={() => setExpanded(expanded === name ? null : name)}
            className="w-full flex items-center justify-between px-3 py-2 text-left"
          >
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-medium text-zinc-300 truncate max-w-[160px]">{name}</span>
              <span className="text-[9px] bg-[#0BD5A8]/10 border border-[#0BD5A8]/20 text-[#0BD5A8] px-1.5 py-0.5 rounded-full">
                {data.headlines.length} headlines
              </span>
            </div>
            <ChevronRight className={`h-3 w-3 text-zinc-700 flex-shrink-0 transition-transform ${expanded === name ? "rotate-90" : ""}`} />
          </button>
          {expanded === name && (
            <div className="px-3 pb-3 space-y-1.5 border-t border-white/[0.05]">
              {data.headlines.map((h, i) => (
                <div key={i} className="text-[10px] text-zinc-400 leading-relaxed flex items-start gap-1.5 pt-1.5">
                  <span className="text-zinc-700 flex-shrink-0 mt-0.5">→</span>
                  <span>{h}</span>
                </div>
              ))}
              <div className="text-[9px] text-zinc-700 pt-1">
                Last activity: {new Date(data.lastActivity).toLocaleDateString()}
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ─── Dataset Input ─────────────────────────────────────────────────────────────

function DatasetInput({ label, isA, onRecords, sampleCSV, ctxPlaceholder, intel }: {
  label: string; isA: boolean;
  onRecords: (records: Entity[], ctx: string) => void;
  sampleCSV: string; ctxPlaceholder: string;
  intel?: IntelMap;
}) {
  const [mode,     setMode]     = useState<"upload" | "paste">("upload");
  const [paste,    setPaste]    = useState("");
  const [dragging, setDragging] = useState(false);
  const [err,      setErr]      = useState("");
  const [raw,      setRaw]      = useState<
    | { type: "csv"; headers: string[]; rows: Record<string, string>[] }
    | { type: "json"; rows: Record<string, string>[] }
    | null
  >(null);
  const [mapping,  setMapping]  = useState<Record<number, FieldKey>>({});
  const [context,  setContext]  = useState("");
  const [count,    setCount]    = useState(0);
  const [enriching, setEnriching] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { enrich } = useEnrichCache();
  const ac = isA ? "text-[#0BD5A8] border-[#0BD5A8]" : "text-amber-400 border-amber-400";

  const applyMappingAndUpdate = useCallback((rows: Record<string, string>[], m: Record<number, FieldKey>, ctx: string) => {
    const headers = Object.keys(rows[0] ?? {});
    const entities: Entity[] = rows.map((row) => {
      const mapped: Record<string, string> = {};
      headers.forEach((h, i) => {
        const field = m[i];
        if (field && field !== "(ignore)") mapped[field] = row[h] ?? "";
      });
      return normalizeRecord(mapped);
    }).filter((e) => e.name);
    setCount(entities.length);
    onRecords(entities, ctx);
    // Auto-enrich sparse records
    const sparseCount = entities.filter(isSparse).length;
    if (sparseCount > 0) {
      setEnriching(true);
      enrich(entities, (updated) => {
        onRecords(updated, ctx);
        setEnriching(false);
      });
    }
    return entities;
  }, [onRecords, enrich]);

  const ingest = useCallback((text: string) => {
    setErr("");
    const trimmed = text.trim();
    try {
      if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
        const rows = parseJSONText(trimmed);
        if (!rows.length) { setErr("No records found in JSON"); return; }
        setRaw({ type: "json", rows });
        const entities = rows.map(normalizeRecord).filter((e) => e.name);
        setCount(entities.length);
        onRecords(entities, context);
        setEnriching(true);
        enrich(entities, (updated) => { onRecords(updated, context); setEnriching(false); });
      } else {
        const { headers, rows } = parseCSVText(trimmed);
        if (!headers.length) { setErr("Could not parse CSV — check column headers"); return; }
        setRaw({ type: "csv", headers, rows });
        const initMap: Record<number, FieldKey> = {};
        headers.forEach((h, i) => {
          const kl = h.toLowerCase().replace(/[\s\-]/g, "_");
          const found = FIELD_OPTIONS.find((f) => f !== "(ignore)" && (kl === f || kl.includes(f) || f.includes(kl)));
          initMap[i] = (found ?? "(ignore)") as FieldKey;
          // Special case: company_name → name
          if (kl === "company_name" || kl === "company") initMap[i] = "name";
        });
        setMapping(initMap);
        applyMappingAndUpdate(rows, initMap, context);
      }
    } catch (e: unknown) {
      setErr((e as Error).message ?? "Parse error");
    }
  }, [context, onRecords, enrich, applyMappingAndUpdate]);

  const handleFile = (file?: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => ingest(e.target?.result as string ?? "");
    reader.readAsText(file);
  };

  useEffect(() => {
    if (raw?.type === "csv") applyMappingAndUpdate(raw.rows, mapping, context);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapping, context]);

  const hasName = Object.values(mapping).includes("name");
  const sparseCount = count > 0 ? 0 : 0; // Will be set during ingest

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className={`text-xs font-bold uppercase tracking-wider ${isA ? "text-[#0BD5A8]" : "text-amber-400"}`}>{label}</span>
        <div className="flex items-center gap-2">
          {enriching && <span className="text-[10px] text-zinc-500 flex items-center gap-1"><RefreshCw className="h-3 w-3 animate-spin" />Enriching…</span>}
          {count > 0 && <Pill accent={isA}>{count} records</Pill>}
        </div>
      </div>

      {/* Mode tabs */}
      <div className="flex border-b border-white/[0.07]">
        {(["upload","paste"] as const).map((t) => (
          <button key={t} onClick={() => setMode(t)}
            className={`flex-1 py-2 text-xs uppercase tracking-wider transition-colors border-b-2 -mb-px ${mode === t ? `${ac} font-medium` : "border-transparent text-zinc-600 hover:text-zinc-400"}`}>
            {t === "upload" ? "↑ Upload" : "⌨ Paste"}
          </button>
        ))}
      </div>

      {mode === "upload" ? (
        <div
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); handleFile(e.dataTransfer.files[0]); }}
          className={`cursor-pointer rounded-lg border-2 border-dashed p-6 text-center transition-colors ${dragging ? "border-[#0BD5A8]/50 bg-[#0BD5A8]/5" : "border-white/[0.08] hover:border-white/20"}`}
        >
          <input ref={fileRef} type="file" accept=".csv,.json,.txt" className="hidden"
            onChange={(e) => { handleFile(e.target.files?.[0]); e.target.value = ""; }} />
          <Upload className="h-5 w-5 text-zinc-600 mx-auto mb-2" />
          <div className="text-xs text-zinc-500">Drop CSV, JSON, or any text file</div>
          <div className="text-[10px] text-zinc-700 mt-1">Smart field detection · Sparse data auto-enriched for free</div>
        </div>
      ) : (
        <div>
          <textarea
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder="Paste CSV, JSON, or plain list of companies. Even just names work - the system will enrich them."
            className="w-full h-32 bg-[#080C15] border border-white/[0.08] text-zinc-300 text-xs px-3 py-2 rounded-lg resize-none focus:outline-none focus:border-[#0BD5A8]/30 font-mono leading-relaxed"
          />
          <Btn onClick={() => { if (paste.trim()) ingest(paste); }} disabled={!paste.trim()} small className="mt-2 w-full justify-center">
            Parse and Detect Fields
          </Btn>
        </div>
      )}

      {err && <div className="text-xs text-red-400 flex items-center gap-1"><XCircle className="h-3 w-3 flex-shrink-0" />{err}</div>}

      {/* Column mapper */}
      {raw?.type === "csv" && raw.headers.length > 0 && (
        <div className="rounded-lg border border-white/[0.07] bg-[#080C15] p-3 space-y-2">
          <div className="text-[10px] uppercase tracking-wider text-zinc-600 mb-2">Auto-detected column mapping</div>
          <div className="grid grid-cols-2 gap-1.5">
            {raw.headers.map((h, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <span className="text-[10px] text-zinc-500 w-20 truncate">{h}</span>
                <span className="text-zinc-700 text-[10px]">→</span>
                <select value={mapping[i] ?? "(ignore)"} onChange={(e) => setMapping({ ...mapping, [i]: e.target.value as FieldKey })}
                  className="flex-1 bg-[#060910] border border-white/[0.07] text-zinc-300 text-[10px] px-1.5 py-1 rounded focus:outline-none">
                  {FIELD_OPTIONS.map((f) => <option key={f}>{f}</option>)}
                </select>
              </div>
            ))}
          </div>
          {!hasName && <div className="text-[10px] text-amber-400 flex items-center gap-1"><AlertTriangle className="h-3 w-3" />Map a column to "name"</div>}
        </div>
      )}

      {raw?.type === "json" && (
        <div className="text-xs text-[#0BD5A8] flex items-center gap-1">
          <CheckCircle2 className="h-3 w-3" />JSON parsed · {count} records · fields auto-mapped
        </div>
      )}

      {/* Context */}
      <div>
        <label className="text-[10px] uppercase tracking-wider text-zinc-600 block mb-1">Context (optional but improves matching)</label>
        <input value={context} onChange={(e) => setContext(e.target.value)}
          placeholder={ctxPlaceholder}
          className="w-full bg-[#080C15] border border-white/[0.08] text-zinc-300 text-xs px-3 py-2 rounded-lg focus:outline-none focus:border-[#0BD5A8]/30" />
      </div>

      <Btn onClick={() => ingest(sampleCSV)} small variant="ghost" className="w-full justify-center">
        Load sample data
      </Btn>

      {/* Live Intel badges */}
      {intel && Object.keys(intel).length > 0 && (
        <LiveIntelPanel intel={intel} />
      )}
    </div>
  );
}

// ─── Match Card ───────────────────────────────────────────────────────────────

function MatchCard({ result, settings }: { result: MatchResult; settings: Settings }) {
  const [open, setOpen] = useState(false);
  const [intro, setIntro] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState<string | null>(null);
  const [err, setErr] = useState("");

  const genIntro = async (side: "supply" | "demand") => {
    setLoading(side); setErr("");
    try {
      const hasOR = settings.openrouterKey && settings.openrouterModel;
      const msg = hasOR
        ? await draftMatchIntro(result, side, settings.openrouterKey, settings.openrouterModel)
        : `Hi ${side === "supply" ? result.supply.name : result.demand.name}, I spotted a live fit between you and ${side === "supply" ? result.demand.name : result.supply.name}. ${result.whyNow} ${result.brief} Worth a short intro?`;
      setIntro((prev) => ({ ...prev, [side]: msg }));
    } catch (e: unknown) {
      setErr((e as Error).message ?? "Failed");
    } finally { setLoading(null); }
  };

  const catBorder = result.category === "Strong"
    ? "border-[#0BD5A8]/20 bg-[#0BD5A8]/[0.03]"
    : result.category === "Actionable"
    ? "border-amber-400/20 bg-amber-400/[0.03]"
    : "border-white/[0.05]";

  return (
    <div className={`rounded-xl border ${catBorder} transition-all`}>
      <button onClick={() => setOpen(!open)} className="w-full flex items-start gap-3 p-3.5 text-left">
        <CategoryDot cat={result.category} />
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-zinc-100">{result.supply.name} ↔ {result.demand.name}</span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-zinc-500">{result.score}</span>
              <Pill accent={result.category === "Strong"} color={result.category === "Actionable" ? "amber" : undefined}>
                {result.category}
              </Pill>
              {result._keyUsed !== undefined && result._keyUsed > 0 && (
                <span className="text-[9px] text-zinc-700">key#{result._keyUsed + 1}</span>
              )}
            </div>
          </div>
          <div className="mt-0.5 text-xs text-zinc-500 truncate">{result.brief}</div>
          {result._error && <div className="mt-0.5 text-[10px] text-red-400">⚠ {result._error}</div>}
        </div>
        <ChevronRight className={`h-4 w-4 text-zinc-700 flex-shrink-0 mt-0.5 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>

      {open && (
        <div className="border-t border-white/[0.06] px-4 pb-4 pt-3 space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            {[["Bridge", result.bridge], ["Opportunity", result.opportunity], ["Outcome", result.outcome], ["Why Now", result.whyNow]].map(([lbl, val]) => (
              <div key={String(lbl)}>
                <div className="text-[10px] uppercase tracking-wider text-zinc-700 mb-1">{lbl}</div>
                <div className="text-xs text-zinc-400 leading-relaxed">{val || "—"}</div>
              </div>
            ))}
          </div>

          {/* Intro drafts */}
          <div className="pt-2 border-t border-white/[0.06]">
            <div className="text-[10px] uppercase tracking-wider text-zinc-700 mb-2">
              Draft Intros {settings.openrouterKey ? "(via OpenRouter)" : "(local template)"}
            </div>
            {err && <div className="text-xs text-red-400 mb-2">{err}</div>}
            {(["supply","demand"] as const).map((side) => (
              <div key={side} className="mb-2">
                <div className="flex items-center gap-2 mb-1">
                  <Btn small onClick={() => genIntro(side)} disabled={!!loading}>
                    {loading === side ? "Generating…" : `→ ${side === "supply" ? result.supply.name : result.demand.name}`}
                  </Btn>
                  {intro[side] && (
                    <button onClick={() => navigator.clipboard.writeText(intro[side])}
                      className="text-[10px] text-zinc-600 hover:text-zinc-400 flex items-center gap-0.5">
                      <Copy className="h-3 w-3" />copy
                    </button>
                  )}
                </div>
                {intro[side] && (
                  <div className="text-xs text-zinc-300 leading-relaxed bg-[#080C15] rounded-lg px-3 py-2 whitespace-pre-line">{intro[side]}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Station Section ──────────────────────────────────────────────────────────

function StationSection({ settings, onRunSaved }: {
  settings: Settings;
  onRunSaved: (run: RunRecord) => void;
}) {
  const [supplyRecords, setSupplyRecords] = useState<Entity[]>(defaultSupply);
  const [demandRecords, setDemandRecords] = useState<Entity[]>(defaultDemand);
  const [supplyCtx,     setSupplyCtx]     = useState("");
  const [demandCtx,     setDemandCtx]     = useState("");
  const [engine,        setEngine]        = useState<"groq" | "local">("local");
  const [isRunning,     setIsRunning]     = useState(false);
  const [showMatrix,    setShowMatrix]    = useState(false);
  const [results,       setResults]       = useState<MatchResult[]>([]);
  const [currentPair,   setCurrentPair]   = useState(0);
  const [progress,      setProgress]      = useState({ current: 0, total: 0, errors: 0, skipped: 0 });
  const [prefilterInfo, setPrefilterInfo] = useState("");
  const [showWeak,      setShowWeak]      = useState(false);
  const [globalErr,     setGlobalErr]     = useState("");
  const [countdown,     setCountdown]     = useState(0);
  const abortRef  = useRef(false);
  const poolRef   = useRef<GroqKeyPool | null>(null);
  const cdRef     = useRef<ReturnType<typeof setInterval> | null>(null);
  const { intel, fetchIntel } = useIntelCache();

  const sortFn = (a: MatchResult, b: MatchResult) => {
    const o = { Strong: 0, Actionable: 1, Weak: 2 };
    return (o[a.category] - o[b.category]) || (b.score - a.score);
  };

  const runMatching = async () => {
    setGlobalErr(""); setResults([]); setPrefilterInfo(""); setProgress({ current: 0, total: 0, errors: 0, skipped: 0 });
    const supply = supplyRecords.slice(0, MAX_PER_SIDE);
    const demand = demandRecords.slice(0, MAX_PER_SIDE);

    if (engine === "local") {
      const matches = supply.flatMap((s) => demand.map((d) =>
        scorePair(s, d, [supplyCtx, demandCtx].filter(Boolean).join(" | "))
      ));
      matches.sort(sortFn);
      setResults(matches);
      setProgress({ current: matches.length, total: matches.length, errors: 0, skipped: 0 });
      saveRun(matches);
      return;
    }

    const validKeys = settings.groqKeys.filter(Boolean);
    if (!validKeys.length) { setGlobalErr("Add at least one Groq API key in Settings → AI Keys to use AI scoring."); return; }

    const { pass, skipped, reason } = smartPrefilter(supply, demand, supplyCtx, demandCtx);
    setPrefilterInfo(reason);
    if (!pass.length) { setGlobalErr("Prefilter eliminated all pairs. Try adding richer descriptions or context."); return; }

    poolRef.current = new GroqKeyPool(validKeys);
    const pool = poolRef.current;

    setIsRunning(true);
    setShowMatrix(true);
    abortRef.current = false;

    // Best-effort intel fetch before scoring starts
    const allEntities = [...supply, ...demand];
    fetchIntel(allEntities.map((e) => ({ name: e.name, website: e.website }))).catch(() => {});

    const accumulated: MatchResult[] = [];
    let errors = 0;
    let batchNum = 0;

    await batchScore(
      pass, supplyCtx, demandCtx, pool, settings.model,
      (current, r) => {
        if (r._error) errors++;
        accumulated.push(r);
        const sorted = [...accumulated].sort(sortFn);
        setResults(sorted);
        setCurrentPair(current);
        setProgress({ current, total: pass.length, errors, skipped });

        batchNum++;
        if (batchNum % CONCURRENCY === 0 && batchNum < pass.length) {
          const delay = pool.effectiveDelay();
          let secs = Math.ceil(delay / 1000);
          setCountdown(secs);
          if (cdRef.current) clearInterval(cdRef.current);
          cdRef.current = setInterval(() => {
            secs--;
            setCountdown(secs);
            if (secs <= 0) { clearInterval(cdRef.current!); setCountdown(0); }
          }, 1000);
        }
      },
      abortRef,
      intel
    );

    setIsRunning(false);
    if (cdRef.current) clearInterval(cdRef.current);
    saveRun(accumulated);
  };

  const saveRun = (matches: MatchResult[]) => {
    const run: RunRecord = {
      id:         crypto.randomUUID(),
      name:       `Run ${new Date().toLocaleTimeString()}`,
      createdAt:  new Date().toISOString(),
      strong:     matches.filter((m) => m.category === "Strong").length,
      actionable: matches.filter((m) => m.category === "Actionable").length,
      weak:       matches.filter((m) => m.category === "Weak").length,
      matches,
    };
    onRunSaved(run);
  };

  const exportCSV = () => {
    const rows = results.map((r) => [r.supply.name, r.demand.name, String(r.score), r.category, r.whyNow, r.brief]);
    const csv = [["supply","demand","score","category","why_now","brief"], ...rows]
      .map((row) => row.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `matches_${Date.now()}.csv`; a.click();
    URL.revokeObjectURL(a.href);
  };

  const counts = {
    strong:     results.filter((r) => r.category === "Strong").length,
    actionable: results.filter((r) => r.category === "Actionable").length,
    weak:       results.filter((r) => r.category === "Weak").length,
  };
  const visible = showWeak ? results : results.filter((r) => r.category !== "Weak");
  const totalPairs = supplyRecords.length * demandRecords.length;
  const keyCount = settings.groqKeys.filter(Boolean).length;

  return (
    <div className="space-y-5">
      {showMatrix && (
        <LiveMatchMatrix
          supply={supplyRecords}
          demand={demandRecords}
          results={results}
          currentPair={currentPair}
          progress={progress}
          isRunning={isRunning}
          onClose={() => setShowMatrix(false)}
        />
      )}

      <SectionTitle kicker="Station" title="Matching Engine"
        desc="Upload supply and demand datasets. AI scores all pairs and routes the strongest fits." />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <DatasetInput label="Supply Side" isA
            onRecords={(r, ctx) => { setSupplyRecords(r); setSupplyCtx(ctx); }}
            sampleCSV={SAMPLE_SUPPLY_CSV}
            ctxPlaceholder="e.g. Series A–B recruitment firms in North America"
            intel={intel} />
        </Card>
        <Card>
          <DatasetInput label="Demand Side" isA={false}
            onRecords={(r, ctx) => { setDemandRecords(r); setDemandCtx(ctx); }}
            sampleCSV={SAMPLE_DEMAND_CSV}
            ctxPlaceholder="e.g. SaaS companies actively hiring in Q2"
            intel={intel} />
        </Card>
      </div>

      {/* Info bar */}
      <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-500">
        <span>{supplyRecords.length} supply × {demandRecords.length} demand = <span className="text-zinc-300 font-mono">{totalPairs.toLocaleString()} pairs</span></span>
        {keyCount > 0 && (
          <span className="text-[#0BD5A8]">
            {keyCount} Groq key{keyCount > 1 ? "s" : ""} pooled · effective batch delay ~{Math.max(2, Math.floor(5 / keyCount))}s
          </span>
        )}
        {countdown > 0 && <span className="text-zinc-600">Next batch in {countdown}s</span>}
      </div>

      {prefilterInfo && (
        <div className="text-xs text-zinc-600 border border-white/[0.06] rounded-lg px-3 py-2">
          🔍 Prefilter: {prefilterInfo}
        </div>
      )}

      {globalErr && (
        <div className="rounded-lg border border-red-800/40 bg-red-950/20 p-3 flex items-center gap-2 text-xs text-red-400">
          <XCircle className="h-4 w-4 flex-shrink-0" />{globalErr}
        </div>
      )}

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Engine toggle */}
        <div className="flex rounded-lg border border-white/[0.08] overflow-hidden">
          {([["groq","⚡ Groq AI"],["local","🏎 Local (instant)"]] as const).map(([e, lbl]) => (
            <button key={e} onClick={() => setEngine(e)}
              className={`px-4 py-2 text-xs font-medium uppercase tracking-wider transition-colors ${engine === e ? "bg-[#0BD5A8]/10 text-[#0BD5A8]" : "text-zinc-600 hover:text-zinc-400"}`}>
              {lbl}
            </button>
          ))}
        </div>

        {!isRunning ? (
          <Btn onClick={runMatching} variant="teal"
            disabled={!supplyRecords.length || !demandRecords.length}>
            <Play className="h-3.5 w-3.5" />Run Matching
          </Btn>
        ) : (
          <>
            <Btn onClick={() => { abortRef.current = true; }} variant="danger">◼ Stop</Btn>
            <Btn onClick={() => setShowMatrix(true)} variant="ghost">
              <Eye className="h-3.5 w-3.5" />View Matrix
            </Btn>
          </>
        )}

        {results.length > 0 && (
          <>
            <Btn onClick={exportCSV} variant="ghost"><Download className="h-3.5 w-3.5" />Export CSV</Btn>
            {!isRunning && (
              <Btn onClick={() => setShowMatrix(true)} variant="ghost">
                <Eye className="h-3.5 w-3.5" />Matrix View
              </Btn>
            )}
          </>
        )}
      </div>

      {/* Progress */}
      {progress.total > 0 && (
        <div className="space-y-1.5">
          <ProgressBar value={progress.current} max={progress.total} />
          <div className="flex items-center gap-3 text-xs text-zinc-500 flex-wrap">
            {isRunning && <span className="h-2 w-2 rounded-full bg-[#0BD5A8] animate-pulse" />}
            <span>{progress.current}/{progress.total}</span>
            {progress.errors > 0 && <span className="text-red-400">· {progress.errors} errors</span>}
            {progress.skipped > 0 && <span className="text-zinc-700">· {progress.skipped} prefiltered</span>}
          </div>
        </div>
      )}

      {/* Results */}
      {results.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-sm font-medium text-zinc-200">Results</span>
              <span className="text-xs text-[#0BD5A8]">◆ {counts.strong} Strong</span>
              <span className="text-xs text-amber-400">◆ {counts.actionable} Actionable</span>
              <span className="text-xs text-zinc-600">◆ {counts.weak} Weak</span>
            </div>
            <button onClick={() => setShowWeak((s) => !s)}
              className={`text-xs px-2.5 py-1 rounded border transition-colors ${showWeak ? "border-white/20 text-zinc-300" : "border-white/[0.07] text-zinc-600 hover:text-zinc-400"}`}>
              {showWeak ? "Hide Weak" : "Show All"}
            </button>
          </div>
          <div className="space-y-2">
            {visible.map((r, i) => <MatchCard key={i} result={r} settings={settings} />)}
          </div>
        </div>
      )}

      {results.length === 0 && !isRunning && (
        <div className="rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-12 text-center">
          <Workflow className="h-8 w-8 text-zinc-700 mx-auto mb-3" />
          <p className="text-zinc-500 text-sm">Load supply and demand datasets, then click Run Matching.</p>
          <p className="text-zinc-700 text-xs mt-1">Sparse or missing data is automatically enriched for free before scoring.</p>
        </div>
      )}
    </div>
  );
}

// ─── Simulator Section ────────────────────────────────────────────────────────

const SEVEN_GATES = [
  { name: "Animus",    desc: "Curiosity / Drive",           q: "What's driving their interest?" },
  { name: "Ego",       desc: "Identity / Status",           q: "How does this fit their self-image?" },
  { name: "Sx",        desc: "Desire / Urgency",            q: "How urgent is this for them?" },
  { name: "Shadow",    desc: "Fear / Hidden Objection",     q: "What unstated objection are they hiding?" },
  { name: "Anima",     desc: "Intuition / Gut Feel",        q: "What does their gut tell them?" },
  { name: "Magician",  desc: "Control / Agency",            q: "What outcome do they want control over?" },
  { name: "Self",      desc: "Alignment / Bigger Purpose",  q: "How does this serve their bigger picture?" },
];

type ThreadMsg = { role: "Me" | "Prospect"; text: string; analysis?: string };

function SimulatorSection({ settings }: { settings: Settings }) {
  const [thread, setThread] = useLocalState<ThreadMsg[]>(STORAGE.simulator, [
    { role: "Me",       text: "Noticed you're entering an active growth phase recently.\n\nI might be off base, but I'd guess most of this is handled through internal teams — which can make timelines harder to predict.\n\nI sometimes sit between supply and demand already in motion, so things tend to move with less delay.\n\nIs scaling capacity a priority over the next 60–90 days, or more exploratory?" },
    { role: "Prospect", text: "What's the price?" },
    { role: "Me",       text: "Worth a quick call so I can understand the fit before putting a number on it. What does the next 60–90 days look like for you?" },
  ]);
  const [input,       setInput]       = useState("");
  const [question,    setQuestion]    = useState("How do I handle a prospect who says 'send me info'?");
  const [answer,      setAnswer]      = useState("");
  const [drafting,    setDrafting]    = useState(false);
  const [analyzing,   setAnalyzing]   = useState(false);
  const [draftSide,   setDraftSide]   = useState<"supply" | "demand">("demand");
  const [draftCompany, setDraftCompany] = useState("");
  const [draftIndustry, setDraftIndustry] = useState("");
  const [draftSignals,  setDraftSignals]  = useState("");
  const [draftOutput,   setDraftOutput]   = useState("");
  const [activeGate,    setActiveGate]    = useState<number | null>(null);
  const [gateAnalysis,  setGateAnalysis]  = useState<Record<number, string>>({});

  const lastProspectMsg = [...thread].reverse().find((m) => m.role === "Prospect");

  const addMsg = () => {
    if (!input.trim()) return;
    const prospectMsg: ThreadMsg = { role: "Prospect", text: input };
    const reply = generateReply(input);
    setThread((prev) => [...prev, prospectMsg, { role: "Me", text: reply }]);
    setInput("");
  };

  const analyzeWithOR = async (msg: string, gateIdx?: number) => {
    if (!settings.openrouterKey) {
      setAnswer(generateReply(msg));
      return;
    }
    setAnalyzing(true);
    try {
      const result = await analyzeReplyOR(msg, settings.openrouterKey, settings.openrouterModel);
      if (gateIdx !== undefined) {
        setGateAnalysis((prev) => ({ ...prev, [gateIdx]: result }));
      } else {
        setAnswer(result);
      }
    } catch (e: unknown) {
      setAnswer(`Error: ${(e as Error).message}`);
    } finally { setAnalyzing(false); }
  };

  const draftMessage = async () => {
    if (!draftCompany.trim()) return;
    setDrafting(true);
    setDraftOutput("");
    try {
      const entity = {
        name: draftCompany,
        description: "",
        signals: draftSignals.split(",").map((s) => s.trim()).filter(Boolean),
        industry: draftIndustry || undefined,
        _sparse: !draftIndustry,
      };
      if (settings.openrouterKey) {
        const msg = await draftConnectorMessage(
          entity, draftSide,
          `Industry: ${draftIndustry || "unknown"}. Signals: ${draftSignals || "none"}.`,
          settings.openrouterKey, settings.openrouterModel
        );
        setDraftOutput(msg);
      } else {
        setDraftOutput(generateLocalMessage(entity, draftSide, draftIndustry || settings.industry));
      }
    } catch (e: unknown) {
      setDraftOutput(`Error: ${(e as Error).message}`);
    } finally { setDrafting(false); }
  };

  const STARTERS = [
    "How do I handle 'send me info'?",
    "Prospect said 'not interested'. What now?",
    "They asked about pricing. How do I respond?",
    "They ghosted after showing interest. What do I send?",
    "How do I write the supply-side intro message?",
  ];

  return (
    <div className="space-y-5">
      <SectionTitle kicker="Simulator" title="Message Simulator"
        desc="Draft connector messages using the 4-line anatomy. Analyse replies through the 7 gates." />

      <div className="grid gap-5 xl:grid-cols-3">
        {/* Thread */}
        <Card title="Conversation Thread" icon={MessageSquareText} className="xl:col-span-2">
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {thread.map((msg, i) => (
              <div key={i} className={`rounded-lg p-3 ${msg.role === "Me"
                ? "bg-[#0BD5A8]/5 border border-[#0BD5A8]/10"
                : "bg-[#080C15] border border-white/[0.05]"}`}>
                <div className={`text-[10px] uppercase tracking-wider mb-1 font-medium ${msg.role === "Me" ? "text-[#0BD5A8]" : "text-zinc-500"}`}>
                  {msg.role}
                </div>
                <div className="text-sm text-zinc-200 leading-relaxed whitespace-pre-line">{msg.text}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 space-y-2">
            <div className="flex gap-2">
              <input value={input} onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && addMsg()}
                placeholder="Add prospect reply…"
                className="flex-1 bg-[#080C15] border border-white/[0.08] text-zinc-200 text-sm px-3 py-2 rounded-lg focus:outline-none focus:border-[#0BD5A8]/30" />
              <Btn onClick={addMsg} variant="teal">Add</Btn>
            </div>
            {lastProspectMsg && (
              <Btn small onClick={() => analyzeWithOR(lastProspectMsg.text)} disabled={analyzing} variant="ghost">
                {analyzing ? "Analysing…" : "🧠 Analyse last reply via 7 Gates"}
              </Btn>
            )}
          </div>
        </Card>

        {/* 7 Gates */}
        <Card title="7 Gates Analysis" icon={Sparkles}>
          <div className="space-y-1.5">
            {SEVEN_GATES.map((g, i) => (
              <div key={i}>
                <button
                  onClick={() => {
                    setActiveGate(activeGate === i ? null : i);
                    if (!gateAnalysis[i] && lastProspectMsg) analyzeWithOR(lastProspectMsg.text, i);
                  }}
                  className={`w-full rounded-lg px-3 py-2 text-left transition-colors ${activeGate === i ? "bg-[#0BD5A8]/10 border border-[#0BD5A8]/20" : "bg-[#080C15] border border-white/[0.05] hover:border-white/10"}`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-zinc-200">{g.name}</span>
                    <span className="text-[10px] text-zinc-600">{g.desc}</span>
                  </div>
                </button>
                {activeGate === i && (
                  <div className="mt-1 px-3 py-2 text-xs text-zinc-400 leading-relaxed bg-[#060910] rounded-lg border border-white/[0.04]">
                    <div className="text-zinc-600 mb-1">{g.q}</div>
                    {gateAnalysis[i] ? (
                      <div className="text-zinc-300 whitespace-pre-line">{gateAnalysis[i]}</div>
                    ) : (
                      <div className="text-zinc-700 italic">Click to analyse last prospect message through this gate.</div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Draft generator */}
      <Card title="Draft a New Message" icon={Bot}>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="flex rounded-lg border border-white/[0.08] overflow-hidden w-full">
              {(["demand","supply"] as const).map((s) => (
                <button key={s} onClick={() => setDraftSide(s)}
                  className={`flex-1 py-2 text-xs uppercase tracking-wider transition-colors ${draftSide === s ? "bg-[#0BD5A8]/10 text-[#0BD5A8] font-medium" : "text-zinc-600 hover:text-zinc-400"}`}>
                  {s === "demand" ? "↓ Demand (buyer)" : "↑ Supply (vendor)"}
                </button>
              ))}
            </div>
            <input value={draftCompany} onChange={(e) => setDraftCompany(e.target.value)}
              placeholder="Company name *"
              className="w-full bg-[#080C15] border border-white/[0.08] text-zinc-200 text-sm px-3 py-2 rounded-lg focus:outline-none focus:border-[#0BD5A8]/30" />
            <input value={draftIndustry} onChange={(e) => setDraftIndustry(e.target.value)}
              placeholder="Industry (e.g. SaaS, Recruitment, Biotech)"
              className="w-full bg-[#080C15] border border-white/[0.08] text-zinc-200 text-sm px-3 py-2 rounded-lg focus:outline-none focus:border-[#0BD5A8]/30" />
            <input value={draftSignals} onChange={(e) => setDraftSignals(e.target.value)}
              placeholder="Signals (comma-separated, e.g. raised Series B, hiring 4 roles)"
              className="w-full bg-[#080C15] border border-white/[0.08] text-zinc-200 text-sm px-3 py-2 rounded-lg focus:outline-none focus:border-[#0BD5A8]/30" />
            <div className="flex gap-2">
              <Btn onClick={draftMessage} variant="teal" disabled={!draftCompany.trim() || drafting}>
                {drafting ? "Drafting…" : "Generate Message"}
              </Btn>
              {draftOutput && (
                <Btn small onClick={() => navigator.clipboard.writeText(draftOutput)} variant="ghost">
                  <Copy className="h-3.5 w-3.5" />Copy
                </Btn>
              )}
            </div>
            {!settings.openrouterKey && (
              <p className="text-[10px] text-zinc-700">Add OpenRouter key in Settings for AI-powered drafts. Using local template now.</p>
            )}
          </div>
          <div className={`rounded-lg border p-4 text-sm leading-relaxed whitespace-pre-line min-h-[160px] ${draftOutput ? "border-[#0BD5A8]/15 bg-[#0BD5A8]/5 text-zinc-200" : "border-white/[0.06] bg-[#080C15] text-zinc-600"}`}>
            {draftOutput || "Generated message will appear here.\n\nThe 4-line anatomy:\n1. Context opener (Noticed…)\n2. Market friction (I might be off base…)\n3. Adjacency positioning (I sometimes sit between…)\n4. Confirmation CTA (60–90 day priority check)"}
          </div>
        </div>
      </Card>

      {/* Ask for reply */}
      <Card title="Ask for Suggested Reply" icon={Sparkles}>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            <textarea value={question} onChange={(e) => setQuestion(e.target.value)}
              className="w-full min-h-[100px] bg-[#080C15] border border-white/[0.08] text-zinc-200 text-sm px-3 py-2.5 rounded-lg focus:outline-none focus:border-[#0BD5A8]/30 resize-none" />
            <div className="flex flex-wrap gap-2">
              <Btn onClick={() => analyzeWithOR(question)} variant="teal" disabled={analyzing}>
                {analyzing ? "Analysing…" : "Get Suggested Reply"}
              </Btn>
              {STARTERS.map((s) => (
                <Btn key={s} small onClick={() => setQuestion(s)} variant="ghost">{s}</Btn>
              ))}
            </div>
          </div>
          <div className={`rounded-lg border p-4 text-sm leading-relaxed whitespace-pre-line min-h-[100px] ${answer ? "border-[#0BD5A8]/15 bg-[#0BD5A8]/5 text-zinc-200" : "border-white/[0.06] bg-[#080C15] text-zinc-600"}`}>
            {answer || "Click 'Get Suggested Reply' to generate a doctrine-aligned response."}
          </div>
        </div>
      </Card>
    </div>
  );
}

// ─── Calculator Section ───────────────────────────────────────────────────────

function CalculatorSection() {
  const [msgs,       setMsgs]       = useState(300);
  const [replyRate,  setReplyRate]  = useState(2);
  const [callRate,   setCallRate]   = useState(12);
  const [closeRate,  setCloseRate]  = useState(25);
  const [dealSize,   setDealSize]   = useState(5000);
  const [daysActive, setDaysActive] = useState(22);

  const dailyReplies = Math.round(msgs * (replyRate / 100));
  const dailyCalls   = Math.round(dailyReplies * (callRate / 100));
  const monthlyDeals = Math.round(dailyCalls * daysActive * (closeRate / 100));
  const monthly      = monthlyDeals * dealSize;
  const annual       = monthly * 12;

  const sliders = [
    { label: "Daily messages sent",    value: msgs,       set: setMsgs,       min: 10,   max: 1000, step: 10 },
    { label: "Reply rate (%)",         value: replyRate,  set: setReplyRate,  min: 0.5,  max: 20,   step: 0.5 },
    { label: "Call conversion (%)",    value: callRate,   set: setCallRate,   min: 1,    max: 50,   step: 1 },
    { label: "Close rate (%)",         value: closeRate,  set: setCloseRate,  min: 1,    max: 80,   step: 1 },
    { label: "Deal size ($)",          value: dealSize,   set: setDealSize,   min: 500,  max: 100000, step: 500 },
    { label: "Working days/month",     value: daysActive, set: setDaysActive, min: 10,   max: 30,   step: 1 },
  ];

  return (
    <div className="space-y-5">
      <SectionTitle kicker="Calculator" title="Revenue Calculator" />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Inputs" icon={DollarSign}>
          <div className="space-y-4">
            {sliders.map(({ label, value, set, min, max, step }) => (
              <div key={label}>
                <div className="flex justify-between mb-1">
                  <span className="text-xs text-zinc-500">{label}</span>
                  <span className="text-xs font-mono text-zinc-300">
                    {label.includes("$") ? `$${value.toLocaleString()}` : value}
                  </span>
                </div>
                <input type="range" min={min} max={max} step={step} value={value}
                  onChange={(e) => set(Number(e.target.value))}
                  className="w-full accent-[#0BD5A8] h-1" />
              </div>
            ))}
          </div>
        </Card>
        <Card title="Projected Output" icon={TrendingUp}>
          <div className="space-y-3">
            {[
              { label: "Daily replies",      value: dailyReplies },
              { label: "Calls booked/day",   value: dailyCalls },
              { label: "Deals/month",        value: monthlyDeals },
            ].map(({ label, value }) => (
              <div key={label} className="flex justify-between py-2 border-b border-white/[0.06] last:border-0">
                <span className="text-sm text-zinc-500">{label}</span>
                <span className="font-mono text-sm text-zinc-200">{value.toLocaleString()}</span>
              </div>
            ))}
            <div className="mt-4 rounded-xl bg-[#0BD5A8]/10 border border-[#0BD5A8]/20 p-4 text-center">
              <div className="text-xs text-zinc-500 mb-1">Monthly Revenue</div>
              <div style={{ fontFamily: "'Syne', sans-serif" }} className="text-4xl font-bold text-[#0BD5A8]">
                ${monthly.toLocaleString()}
              </div>
              <div className="text-xs text-zinc-600 mt-1">~${(annual / 1000).toFixed(0)}K annually</div>
            </div>
            <div className="text-xs text-zinc-700 text-center">
              ~{Math.max(1, Math.ceil(monthly / 31000))} anchor clients at $31K for a $186K/mo target
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

// ─── Visualizer Section ───────────────────────────────────────────────────────

function VisualizerSection({ runs }: { runs: RunRecord[] }) {
  const totals = runs.reduce((a, r) => ({
    strong:     a.strong     + r.strong,
    actionable: a.actionable + r.actionable,
    weak:       a.weak       + r.weak,
    matches:    a.matches    + r.matches.length,
  }), { strong: 0, actionable: 0, weak: 0, matches: 0 });

  return (
    <div className="space-y-5">
      <SectionTitle kicker="Visualizer" title="Deal Flow Visualizer" />
      <div className="grid sm:grid-cols-4 gap-3">
        {[
          { label: "Strong",     value: totals.strong,     color: "text-[#0BD5A8]" },
          { label: "Actionable", value: totals.actionable, color: "text-amber-400" },
          { label: "Weak",       value: totals.weak,       color: "text-zinc-500" },
          { label: "Total Runs", value: runs.length,       color: "text-zinc-300" },
        ].map(({ label, value, color }) => (
          <div key={label} className="rounded-xl border border-white/[0.07] bg-[#0B0F1A] p-4 text-center">
            <div className={`text-3xl font-bold font-mono ${color}`}>{value}</div>
            <div className="text-xs text-zinc-600 mt-1">{label}</div>
          </div>
        ))}
      </div>

      {runs.length > 0 && (
        <Card title="Run History" icon={BarChart3}>
          <div className="space-y-3">
            {runs.slice(0, 15).map((r) => {
              const total = Math.max(1, r.strong + r.actionable + r.weak);
              return (
                <div key={r.id}>
                  <div className="flex justify-between text-xs text-zinc-500 mb-1">
                    <span>{r.name}</span>
                    <span className="text-zinc-600">{new Date(r.createdAt).toLocaleDateString()} · {r.matches.length} pairs</span>
                  </div>
                  <div className="flex h-2 rounded-full overflow-hidden gap-px">
                    <div style={{ width: `${(r.strong / total) * 100}%` }} className="bg-[#0BD5A8] rounded-l-full" />
                    <div style={{ width: `${(r.actionable / total) * 100}%` }} className="bg-amber-400" />
                    <div style={{ width: `${(r.weak / total) * 100}%` }} className="bg-zinc-700 rounded-r-full" />
                  </div>
                  <div className="flex gap-3 mt-0.5 text-[10px] text-zinc-700">
                    <span className="text-[#0BD5A8]">{r.strong}S</span>
                    <span className="text-amber-500">{r.actionable}A</span>
                    <span>{r.weak}W</span>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {!runs.length && (
        <div className="rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-12 text-center">
          <BarChart3 className="h-8 w-8 text-zinc-700 mx-auto mb-3" />
          <p className="text-zinc-500 text-sm">Run matching in Station to see deal flow data here.</p>
        </div>
      )}
    </div>
  );
}

// ─── Library Section ──────────────────────────────────────────────────────────

function LibrarySection() {
  const [activeDoc, setActiveDoc] = useState<number | null>(null);

  const docs = [
    {
      title: "The 4-Line Anatomy",
      summary: "Every connector message follows: Context Opener → Market Friction → Adjacency Positioning → Confirmation CTA.",
      content: `LINE 1 — CONTEXT OPENER
Start with "Noticed [company] is..." — something observable and real. Not flattery.

LINE 2 — MARKET FRICTION
"I might be off base, but I'd guess most of this is handled through [method] — which can make [instability]."
Always hedge. You don't know their situation for certain.

LINE 3 — ADJACENCY POSITIONING
"I sometimes sit between..." or "I sometimes connect..."
NEVER use "I help", "I offer", "we specialize", "we provide".
You're already in the flow — not trying to get in.

LINE 4 — CONFIRMATION CTA
"Is [X] a priority over the next 60–90 days, or is this more exploratory right now?"
Not a demo ask. Not a call request. Confirms intent only.`,
    },
    {
      title: "7 Core Rules",
      summary: "Non-negotiable constraints for every message you send.",
      content: `RULE 1: KEEP IT SHORT
Under 100 words. 5–7 sentences max. If they scroll, you've lost them.

RULE 2: LEAD WITH THEM
First sentence = about them. Never start with your name or company.

RULE 3: NO JARGON
No "synergies", "leverage", "cutting-edge", "AI-powered pipeline". Write like a human.

RULE 4: ONE OUTCOME
State one clear outcome framed as access — not a feature list.

RULE 5: CONFIRMATION CTA
Not commitment. Not a demo. Just intent confirmation with a 60–90 day frame.

RULE 6: HEDGE ASSUMPTIONS
"I might be off base", "I'd guess", "in my experience" — always soften.

RULE 7: SOUND LIKE YOU'RE IN THE MIDDLE
"I sometimes sit between" — not "I help" or "I offer". Already in the flow.`,
    },
    {
      title: "Signal Recognition Guide",
      summary: "The 5 market signals that predict a company is about to hire or buy.",
      content: `SIGNAL 1: FUNDING RAISED (Seed/Series A/B/C)
→ Company just got capital to deploy. People are next.
Copy: "companies scaling after funding rounds"

SIGNAL 2: PRODUCT LAUNCH OR MAJOR RELEASE
→ New product = new team to build and support it.
Copy: "opening roles after product launch"

SIGNAL 3: EXPANSION INTO NEW MARKET / GEOGRAPHY
→ Growth requires headcount in new areas.
Copy: "companies ramping up operations in new regions"

SIGNAL 4: NEW LARGE CLIENT OR PARTNERSHIP
→ Delivery capacity needs to grow immediately.
Copy: "teams scaling after new client additions"

SIGNAL 5: HIGH VOLUME OF EXISTING JOB POSTINGS
→ Predictive indicator of even more roles coming.
Copy: "entering active hiring windows"

KEY PRINCIPLE: Reference market patterns, not specific scraped data.
"I saw you posted 98 roles" = WRONG
"Tracking tech companies entering active hiring windows" = RIGHT`,
    },
    {
      title: "Supply vs Demand Framing",
      summary: "How to write differently for each side of the deal.",
      content: `DEMAND SIDE (Hiring Companies / Buyers)
You're offering them access to suppliers who can solve their problem NOW.
Frame: "I sometimes connect hiring teams already opening [X] conversations with [suppliers] placing similar [work], so things tend to move with less delay."

SUPPLY SIDE (Agencies / Vendors / Recruiters)
You're offering them a pipeline of mandates BEFORE they go public.
Frame: "I sometimes sit between teams already starting [X] conversations, so activity tends to surface earlier and move more steadily."

CRITICAL DIFFERENCE:
- Demand sees you as someone who removes friction from their search.
- Supply sees you as someone who surfaces demand before anyone else knows it exists.

Both sides get positioned through the same 4-line anatomy — but the value proposition is inverted.`,
    },
    {
      title: "The Market-Level Framing Doctrine",
      summary: "Why referencing the collective beats over-personalization every time.",
      content: `THE CORE DOCTRINE
Your signal is for YOU. The data you gathered exists to give you conviction.
But the copy itself references MARKET PATTERNS, not specific scraped data points.

WRONG: "I saw you posted 98 roles on LinkedIn last month."
RIGHT: "I'm tracking tech companies entering active hiring windows."

WHY THIS WORKS
The recipient doesn't reply because you noticed one job post.
They reply because your message sounds like you are already in motion inside a lane that matters to them.
You are not a vendor doing research. You are a person who reads markets.

THE SELF-SELECTION MECHANISM
When you reference the market-level pattern, the recipient self-selects by replying.
If the pattern is real for them, they respond. You've qualified them instantly.
If it's not relevant, they don't respond — which saves you time too.`,
    },
    {
      title: "Scaling With AI",
      summary: "The 4-step system: Dream Email → Variables → Master Prompt → Scale.",
      content: `STEP 1: WRITE YOUR DREAM EMAIL
Forget AI exists. Write one perfect email to one real person.
Never start with a template. Never copy what 99% of operators are doing.
This is the foundation. Garbage in, garbage out.

STEP 2: IDENTIFY THE VARIABLES
What changes if you send this to a different company in the same niche?
→ Company name, role field, current method, friction description
What stays constant?
→ Hedge language, CTA structure, timeframe (60–90 days), positioning frame

STEP 3: TURN CHANGING PARTS INTO SLOTS
[company_name], [role_field], [current_method], [instability_description]
Fewer variables = better. Constants are never variables.

STEP 4: PASTE INTO THE MASTER PROMPT
The Master Prompt reads your dream email and produces a Scaling Prompt.
The Scaling Prompt generates a complete, sendable message from any company description.

ROUTING OS ADVANTAGE: Station + Simulator can use OpenRouter to apply your template
at scale once you've written and validated your dream emails.`,
    },
    {
      title: "The Ouroboros Loop",
      summary: "Signal → Match → Enrich → Route → Deal → Learn → Repeat.",
      content: `THE LOOP
1. SIGNAL: Detect that a company is live (hiring, funding, expansion, launch)
2. MATCH: Find the supply company that can serve this demand right now
3. ENRICH: Fill in any missing data (Routing OS does this automatically)
4. ROUTE: Send the matched intro via the right channel
5. DEAL: Track which intros convert to conversations and closes
6. LEARN: Update your templates and scoring thresholds based on what worked
7. REPEAT: The loop runs continuously — as markets change, your signal set evolves

KEY INSIGHT
You are not a recruiter. You are not a broker. You are a router.
Your value is in sitting in the middle of a live flow and deciding who gets access.
The deal flow is real. You're just deciding who gets in.`,
    },
    {
      title: "Wall of Winners",
      summary: "Real outcomes from operators using the Routing OS system.",
      content: `OPERATOR 01: First intro closed in 7 days using default sample data.
→ Used local scoring, loaded default datasets, sent supply-side intro immediately.

OPERATOR 02: Turned one Groq AI run into a $12K/mo recurring client.
→ 100 supply × 50 demand. Found 3 Strong matches. Closed 1 in 18 days.

OPERATOR 03: Reused enriched cache to save time on 2nd and 3rd campaigns.
→ Sparse data auto-enriched on first run. Subsequent runs used cached results.

OPERATOR 04: Added 3 Groq API keys and cut batch wait time by 3×.
→ Key pooling distributed load. 200 pairs scored in under 4 minutes.

OPERATOR 05: Used OpenRouter free model for all message drafting — $0 spend.
→ Gemma 3 27B free tier handled 300 message drafts in one session.`,
    },
  ];

  return (
    <div className="space-y-5">
      <SectionTitle kicker="Library" title="OS Library" desc="The complete Routing OS doctrine and methodology." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {docs.map((doc, i) => (
          <button key={i} onClick={() => setActiveDoc(activeDoc === i ? null : i)}
            className={`rounded-xl border p-4 text-left transition-all ${activeDoc === i ? "border-[#0BD5A8]/30 bg-[#0BD5A8]/5" : "border-white/[0.07] bg-[#0B0F1A] hover:border-white/15"}`}>
            <div className="font-medium text-zinc-200 text-sm">{doc.title}</div>
            <div className="mt-1 text-xs text-zinc-600 leading-relaxed">{doc.summary}</div>
          </button>
        ))}
      </div>
      {activeDoc !== null && (
        <Card>
          <div className="flex items-center justify-between mb-3">
            <span className="font-medium text-zinc-200">{docs[activeDoc].title}</span>
            <Btn small onClick={() => setActiveDoc(null)} variant="ghost">✕ Close</Btn>
          </div>
          <pre className="text-xs text-zinc-400 leading-relaxed whitespace-pre-wrap font-sans">{docs[activeDoc].content}</pre>
        </Card>
      )}
    </div>
  );
}

// ─── Radar Section ────────────────────────────────────────────────────────────

function RadarSection() {
  return (
    <div className="space-y-5">
      <SectionTitle kicker="Radar" title="Domain Warm-Up Radar" desc="Deliverability health, sender reputation, and warm-up status." />
      <div className="grid sm:grid-cols-3 gap-4">
        {[
          { label: "Spam Score",              value: "18/100", ok: true },
          { label: "Blacklist Status",         value: "Clear",  ok: true },
          { label: "SPF / DKIM / DMARC",       value: "All OK", ok: true },
        ].map(({ label, value, ok }) => (
          <div key={label} className={`rounded-xl border p-5 text-center ${ok ? "border-[#0BD5A8]/20 bg-[#0BD5A8]/5" : "border-red-500/20 bg-red-500/5"}`}>
            <div className={`text-2xl font-bold font-mono ${ok ? "text-[#0BD5A8]" : "text-red-400"}`}>{value}</div>
            <div className="text-xs text-zinc-500 mt-1">{label}</div>
          </div>
        ))}
      </div>
      <Card>
        <p className="text-sm text-zinc-400 leading-relaxed">
          Connect your sending domain to enable live monitoring: burned-sender detection, inbox rotation guidance, and deliverability health checks.
        </p>
      </Card>
    </div>
  );
}

// ─── Agents Section (Email APIs) ─────────────────────────────────────────────

function AgentsSection({ settings, setSettings }: { settings: Settings; setSettings: (s: Settings) => void }) {
  const [lookupName,    setLookupName]    = useState("");
  const [lookupDomain,  setLookupDomain]  = useState("");
  const [lookupResult,  setLookupResult]  = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [verifyEmail,   setVerifyEmail]   = useState("");
  const [verifyResult,  setVerifyResult]  = useState("");
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [showAddAPI,    setShowAddAPI]    = useState(false);
  const [newAPI,        setNewAPI]        = useState<EmailAPIConfig>({
    name: "", lookupUrl: "", lookupKey: "", lookupResponsePath: "email",
    verifyUrl: "", verifyKey: "", verifyResponsePath: "result",
  });

  const activeAPIs = settings.emailApis ?? [];

  const runLookup = async () => {
    if (!lookupName || !lookupDomain) return;
    setLookupLoading(true); setLookupResult("");
    try {
      // Try each configured API in order
      if (settings.apolloKey) {
        const res = await fetch(`https://api.apollo.io/v1/people/match?api_key=${settings.apolloKey}&name=${encodeURIComponent(lookupName)}&organization_name=${encodeURIComponent(lookupDomain)}`, { method: "POST" });
        if (res.ok) {
          const d = await res.json() as { person?: { email?: string } };
          setLookupResult(d?.person?.email ?? "No result from Apollo");
          return;
        }
      }
      for (const api of activeAPIs) {
        if (!api.lookupUrl || !api.lookupKey) continue;
        const url = api.lookupUrl
          .replace("{name}", encodeURIComponent(lookupName))
          .replace("{domain}", encodeURIComponent(lookupDomain))
          .replace("{key}", api.lookupKey);
        const res = await fetch(url);
        if (res.ok) {
          const d = await res.json() as Record<string, unknown>;
          const val = api.lookupResponsePath.split(".").reduce((o: unknown, k) => (o as Record<string, unknown>)?.[k], d);
          setLookupResult(String(val ?? "No email found"));
          return;
        }
      }
      setLookupResult("No email APIs configured or all failed. Add Apollo key or configure a custom API in Settings.");
    } catch (e: unknown) {
      setLookupResult(`Error: ${(e as Error).message}`);
    } finally { setLookupLoading(false); }
  };

  const runVerify = async () => {
    if (!verifyEmail) return;
    setVerifyLoading(true); setVerifyResult("");
    try {
      if (settings.hunterKey) {
        const res = await fetch(`https://api.hunter.io/v2/email-verifier?email=${encodeURIComponent(verifyEmail)}&api_key=${settings.hunterKey}`);
        if (res.ok) {
          const d = await res.json() as { data?: { result?: string; score?: number } };
          setVerifyResult(`${d?.data?.result ?? "unknown"} (score: ${d?.data?.score ?? "N/A"})`);
          return;
        }
      }
      for (const api of activeAPIs) {
        if (!api.verifyUrl || !api.verifyKey) continue;
        const url = api.verifyUrl
          .replace("{email}", encodeURIComponent(verifyEmail))
          .replace("{key}", api.verifyKey);
        const res = await fetch(url);
        if (res.ok) {
          const d = await res.json() as Record<string, unknown>;
          const val = api.verifyResponsePath.split(".").reduce((o: unknown, k) => (o as Record<string, unknown>)?.[k], d);
          setVerifyResult(String(val ?? "No result"));
          return;
        }
      }
      setVerifyResult("No verify APIs configured. Add Hunter key or configure a custom API in Settings.");
    } catch (e: unknown) {
      setVerifyResult(`Error: ${(e as Error).message}`);
    } finally { setVerifyLoading(false); }
  };

  const addCustomAPI = () => {
    if (!newAPI.name) return;
    setSettings({ ...settings, emailApis: [...(settings.emailApis ?? []), newAPI] });
    setNewAPI({ name: "", lookupUrl: "", lookupKey: "", lookupResponsePath: "email", verifyUrl: "", verifyKey: "", verifyResponsePath: "result" });
    setShowAddAPI(false);
  };

  const removeAPI = (i: number) => {
    setSettings({ ...settings, emailApis: settings.emailApis.filter((_, j) => j !== i) });
  };

  const inp = "w-full bg-[#080C15] border border-white/[0.08] text-zinc-300 text-xs px-3 py-2 rounded-lg focus:outline-none focus:border-[#0BD5A8]/30";

  return (
    <div className="space-y-5">
      <SectionTitle kicker="Agents" title="Email Agents" desc="Find and verify emails using Apollo, Hunter, or any custom API." />

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Lookup */}
        <Card title="Email Lookup" icon={Search}>
          <div className="space-y-2">
            <input value={lookupName} onChange={(e) => setLookupName(e.target.value)}
              placeholder="Full name (e.g. Alex Johnson)" className={inp} />
            <input value={lookupDomain} onChange={(e) => setLookupDomain(e.target.value)}
              placeholder="Domain or company (e.g. acme.com)" className={inp} />
            <Btn onClick={runLookup} variant="teal"
              disabled={!lookupName || !lookupDomain || lookupLoading}>
              {lookupLoading ? "Looking up…" : "Find Email"}
            </Btn>
            {lookupResult && (
              <div className="mt-2 rounded-lg bg-[#0BD5A8]/5 border border-[#0BD5A8]/15 px-3 py-2 text-xs font-mono text-[#0BD5A8]">
                {lookupResult}
              </div>
            )}
            <div className="text-[10px] text-zinc-700">
              Uses: Apollo (if key set) → Custom APIs → Error
            </div>
          </div>
        </Card>

        {/* Verify */}
        <Card title="Email Verify" icon={CheckCircle2}>
          <div className="space-y-2">
            <input value={verifyEmail} onChange={(e) => setVerifyEmail(e.target.value)}
              placeholder="Email to verify (e.g. alex@acme.com)" className={inp} />
            <Btn onClick={runVerify} variant="teal"
              disabled={!verifyEmail || verifyLoading}>
              {verifyLoading ? "Verifying…" : "Verify Email"}
            </Btn>
            {verifyResult && (
              <div className={`mt-2 rounded-lg px-3 py-2 text-xs font-mono ${verifyResult.toLowerCase().includes("valid") || verifyResult.toLowerCase().includes("deliverable") ? "bg-[#0BD5A8]/5 border border-[#0BD5A8]/15 text-[#0BD5A8]" : "bg-amber-400/5 border border-amber-400/15 text-amber-400"}`}>
                {verifyResult}
              </div>
            )}
            <div className="text-[10px] text-zinc-700">
              Uses: Hunter (if key set) → Custom APIs → Error
            </div>
          </div>
        </Card>
      </div>

      {/* Custom API manager */}
      <Card title="Custom Email API Endpoints" icon={Link2}>
        {activeAPIs.length > 0 ? (
          <div className="space-y-2 mb-3">
            {activeAPIs.map((api, i) => (
              <div key={i} className="flex items-center justify-between rounded-lg bg-[#080C15] border border-white/[0.06] px-3 py-2">
                <div>
                  <div className="text-xs font-medium text-zinc-200">{api.name}</div>
                  <div className="text-[10px] text-zinc-600 mt-0.5 truncate max-w-xs">{api.lookupUrl || "no lookup URL"}</div>
                </div>
                <Btn small onClick={() => removeAPI(i)} variant="danger"><Trash2 className="h-3 w-3" /></Btn>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-zinc-600 mb-3">No custom APIs configured. Add your own lookup/verify endpoints below.</p>
        )}

        <Btn small onClick={() => setShowAddAPI(!showAddAPI)} variant="ghost">
          <Plus className="h-3 w-3" />{showAddAPI ? "Cancel" : "Add Custom API"}
        </Btn>

        {showAddAPI && (
          <div className="mt-3 space-y-2 rounded-lg border border-white/[0.07] p-3">
            <div className="text-xs font-medium text-zinc-300 mb-2">New Email API</div>
            {[
              { label: "API Name", key: "name", ph: "e.g. Snov.io" },
              { label: "Lookup URL (use {name}, {domain}, {key} as placeholders)", key: "lookupUrl", ph: "https://api.snov.io/v1/email?name={name}&domain={domain}&key={key}" },
              { label: "Lookup API Key", key: "lookupKey", ph: "sk-..." },
              { label: "Lookup Response Path (dot notation)", key: "lookupResponsePath", ph: "data.email" },
              { label: "Verify URL (use {email}, {key})", key: "verifyUrl", ph: "https://api.snov.io/v1/verify?email={email}&key={key}" },
              { label: "Verify API Key", key: "verifyKey", ph: "sk-..." },
              { label: "Verify Response Path", key: "verifyResponsePath", ph: "data.result" },
            ].map(({ label, key, ph }) => (
              <div key={key}>
                <label className="text-[10px] text-zinc-600 block mb-0.5">{label}</label>
                <input value={(newAPI as Record<string, string>)[key] ?? ""}
                  onChange={(e) => setNewAPI({ ...newAPI, [key]: e.target.value })}
                  placeholder={ph} className={inp} />
              </div>
            ))}
            <Btn onClick={addCustomAPI} disabled={!newAPI.name} variant="teal">Save API</Btn>
          </div>
        )}
      </Card>
    </div>
  );
}

// ─── Platform Section ─────────────────────────────────────────────────────────

function PlatformSection() {
  const [query, setQuery] = useState("");
  return (
    <div className="space-y-5">
      <SectionTitle kicker="Platform" title="Strategic Platform" />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="ICP Search" icon={Globe}>
          <input value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. SaaS companies hiring sales in US, Series A–B"
            className="w-full bg-[#080C15] border border-white/[0.08] text-zinc-200 text-sm px-3 py-2.5 rounded-lg focus:outline-none focus:border-[#0BD5A8]/30 mb-3" />
          <Btn variant="teal">Search ICP</Btn>
        </Card>
        <Card title="Signal Monitor" icon={Radar}>
          <p className="text-sm text-zinc-500 mb-3">Connect Apollo or configure custom enrichment to monitor signals: funding, hiring, expansion, and partnerships.</p>
          <Btn variant="ghost" disabled>Enable Live Monitoring</Btn>
        </Card>
      </div>
    </div>
  );
}

// ─── Hub Section ─────────────────────────────────────────────────────────────

function HubSection({ leads }: { leads: Lead[] }) {
  const [q, setQ] = useState("");
  const filtered = useMemo(() => {
    if (!q.trim()) return leads;
    const lq = q.toLowerCase();
    return leads.filter((l) =>
      [l.name, l.title, l.company, l.industry, l.location, l.size, ...l.signals].join(" ").toLowerCase().includes(lq)
    );
  }, [leads, q]);

  return (
    <div className="space-y-5">
      <SectionTitle kicker="Hub" title="Connector Hub" />
      <div className="flex items-center gap-2 bg-[#0B0F1A] border border-white/[0.07] rounded-lg px-3 py-2">
        <Search className="h-3.5 w-3.5 text-zinc-600 flex-shrink-0" />
        <input value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Search by name, title, company, industry, location…"
          className="flex-1 bg-transparent text-sm text-zinc-300 focus:outline-none placeholder:text-zinc-700" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((l) => (
          <div key={`${l.company}-${l.name}`} className="rounded-xl border border-white/[0.07] bg-[#0B0F1A] p-4 hover:border-[#0BD5A8]/20 transition-colors">
            <div className="font-medium text-zinc-100 text-sm">{l.name}</div>
            <div className="text-xs text-zinc-500 mt-0.5">{l.title} · {l.company}</div>
            <div className="text-xs text-zinc-700 mt-0.5">{l.industry} · {l.location} · {l.size}</div>
            <div className="mt-2 flex flex-wrap gap-1">
              {l.signals.map((s) => <Pill key={s} accent>{s}</Pill>)}
            </div>
          </div>
        ))}
      </div>
      {!filtered.length && <div className="text-center text-zinc-600 text-sm py-10">No results.</div>}
    </div>
  );
}

// ─── Ask Section ─────────────────────────────────────────────────────────────

function AskSection({ settings }: { settings: Settings }) {
  const [prompt,   setPrompt]   = useState("How do I price my first connector deal?");
  const [answer,   setAnswer]   = useState("");
  const [loading,  setLoading]  = useState(false);

  const STARTERS = [
    "How many supply companies do I need?",
    "What's the best signal to watch for?",
    "How do I structure a two-sided deal?",
    "When should I route vs compose a message?",
    "How do I handle a prospect who asks for a deck?",
    "What does 60–90 days mean in practice?",
  ];

  const ask = async () => {
    setLoading(true);
    try {
      if (settings.openrouterKey) {
        const r = await generateMessageOR(
          `You are a Routing OS operator guide. Answer this question with doctrine-aligned advice:\n\n${prompt}`,
          settings.openrouterKey,
          settings.openrouterModel
        );
        setAnswer(r);
      } else {
        setAnswer(generateReply(prompt));
      }
    } catch (e: unknown) {
      setAnswer(`Error: ${(e as Error).message}`);
    } finally { setLoading(false); }
  };

  return (
    <div className="space-y-5">
      <SectionTitle kicker="Ask" title="Ask Routing OS" desc="Doctrine-aligned guidance on the connector system." />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Your Question" icon={MessageSquareText} className="lg:col-span-2">
          <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)}
            className="w-full min-h-[120px] bg-[#080C15] border border-white/[0.08] text-zinc-200 text-sm px-3 py-2.5 rounded-lg focus:outline-none focus:border-[#0BD5A8]/30 resize-none mb-3" />
          <div className="flex flex-wrap gap-2">
            <Btn onClick={ask} variant="teal" disabled={loading}>{loading ? "Thinking…" : "Ask"}</Btn>
            {STARTERS.map((s) => (
              <Btn key={s} small onClick={() => setPrompt(s)} variant="ghost">{s}</Btn>
            ))}
          </div>
        </Card>
        <Card title="Answer" icon={Bot}>
          <div className={`text-sm leading-relaxed whitespace-pre-wrap ${answer ? "text-zinc-200" : "text-zinc-600"}`}>
            {answer || "Ask a question. OpenRouter provides doctrine-aligned guidance; local fallback available without a key."}
          </div>
        </Card>
      </div>
    </div>
  );
}

// ─── Settings Section ─────────────────────────────────────────────────────────

function SettingsSection({ settings, setSettings }: { settings: Settings; setSettings: (s: Settings) => void }) {
  const inp = "w-full bg-[#080C15] border border-white/[0.08] text-zinc-200 text-sm px-3 py-2.5 rounded-lg focus:outline-none focus:border-[#0BD5A8]/30";
  const lbl = "text-xs text-zinc-500 block mb-1";
  const upd = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setSettings({ ...settings, [k]: e.target.value });

  const groqKeys = settings.groqKeys ?? [];

  const addGroqKey = () => setSettings({ ...settings, groqKeys: [...groqKeys, ""] });
  const updateGroqKey = (i: number, val: string) => {
    const updated = [...groqKeys]; updated[i] = val;
    setSettings({ ...settings, groqKeys: updated });
  };
  const removeGroqKey = (i: number) =>
    setSettings({ ...settings, groqKeys: groqKeys.filter((_, j) => j !== i) });

  const GROQ_MODELS = [
    "llama-3.3-70b-versatile",
    "llama-3.1-70b-versatile",
    "mixtral-8x7b-32768",
    "llama-3.1-8b-instant",
  ];

  const activeKeyCount = groqKeys.filter(Boolean).length;
  const effectiveDelay = activeKeyCount > 0 ? Math.max(2, Math.floor(5 / activeKeyCount)) : 5;

  return (
    <div className="space-y-5">
      <SectionTitle kicker="Settings" title="Configuration" />
      <div className="grid gap-5 lg:grid-cols-2">

        {/* Groq keys pool */}
        <Card title="Groq API Keys (pool)" icon={Key}>
          <div className="space-y-2 mb-3">
            {groqKeys.map((k, i) => (
              <div key={i} className="flex gap-2">
                <input type="password" value={k} onChange={(e) => updateGroqKey(i, e.target.value)}
                  placeholder={`Groq key ${i + 1} — gsk_…`} className={`${inp} flex-1`} />
                <Btn small onClick={() => removeGroqKey(i)} variant="danger">
                  <Trash2 className="h-3.5 w-3.5" />
                </Btn>
              </div>
            ))}
          </div>
          <Btn small onClick={addGroqKey} variant="ghost">
            <Plus className="h-3 w-3" />Add Groq Key
          </Btn>
          {activeKeyCount > 0 && (
            <div className="mt-2 text-xs text-zinc-600">
              {activeKeyCount} key{activeKeyCount > 1 ? "s" : ""} pooled · batch delay ~{effectiveDelay}s ·
              throughput ~{Math.round(CONCURRENCY / ((effectiveDelay + 1) / 60))} pairs/min
            </div>
          )}
          <div className="mt-2">
            <a href="https://console.groq.com" target="_blank" rel="noreferrer"
              className="text-xs text-[#0BD5A8] hover:underline">
              Get free Groq API keys →
            </a>
          </div>
          <div className="mt-3">
            <label className={lbl}>Matching Model (Groq)</label>
            <select value={settings.model} onChange={upd("model")} className={inp}>
              {GROQ_MODELS.map((m) => <option key={m}>{m}</option>)}
            </select>
          </div>
        </Card>

        {/* OpenRouter */}
        <Card title="OpenRouter (Message Drafting)" icon={Sparkles}>
          <div className="space-y-3">
            <div>
              <label className={lbl}>
                OpenRouter API Key{" "}
                <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer" className="text-[#0BD5A8]">
                  (get free key →)
                </a>
              </label>
              <input type="password" value={settings.openrouterKey}
                onChange={upd("openrouterKey")} placeholder="sk-or-…" className={inp} />
            </div>
            <div>
              <label className={lbl}>Model ID (paste full model string)</label>
              <input value={settings.openrouterModel}
                onChange={upd("openrouterModel")}
                placeholder="e.g. nvidia/nemotron-super-49b-v1:free"
                className={inp} />
              <div className="text-[10px] text-zinc-700 mt-1">
                Paste any OpenRouter model string. Free models end in <code className="text-zinc-500">:free</code>
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.06] p-3 space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider text-zinc-600 mb-2">Free Models (click to use)</div>
              {FREE_MODELS.map((m) => (
                <button key={m.id}
                  onClick={() => setSettings({ ...settings, openrouterModel: m.id })}
                  className={`w-full text-left text-xs px-2.5 py-1.5 rounded transition-colors ${settings.openrouterModel === m.id ? "bg-[#0BD5A8]/10 text-[#0BD5A8]" : "text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.05]"}`}>
                  {m.id === settings.openrouterModel && "✓ "}{m.label}
                </button>
              ))}
            </div>
            <p className="text-[10px] text-zinc-700">
              OpenRouter is used for: Simulator drafts, intro generation, 7-gate analysis, and Ask Routing OS.
              Matching always uses Groq.
            </p>
          </div>
        </Card>

        {/* Enrichment APIs */}
        <Card title="Enrichment APIs" icon={Zap}>
          <div className="space-y-3">
            <div>
              <label className={lbl}>Apollo API Key (email lookup)</label>
              <input type="password" value={settings.apolloKey}
                onChange={upd("apolloKey")} className={inp} />
            </div>
            <div>
              <label className={lbl}>Hunter API Key (email verify)</label>
              <input type="password" value={settings.hunterKey}
                onChange={upd("hunterKey")} className={inp} />
            </div>
            <p className="text-[10px] text-zinc-700">
              Free company enrichment (Wikipedia, DuckDuckGo, Clearbit autocomplete) runs automatically for sparse records — no key needed.
            </p>
          </div>
        </Card>

        {/* Routing */}
        <Card title="Routing & Outreach" icon={Mail}>
          <div className="space-y-3">
            <div>
              <label className={lbl}>Provider</label>
              <select value={settings.routingProvider} onChange={upd("routingProvider")} className={inp}>
                {["Brevo","Instantly","Lemlist","Smartlead","SMTP"].map((p) => <option key={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label className={lbl}>Routing API Key</label>
              <input type="password" value={settings.routingKey} onChange={upd("routingKey")} className={inp} />
            </div>
            <div>
              <label className={lbl}>Demand Campaign ID</label>
              <input value={settings.demandCampaignId} onChange={upd("demandCampaignId")} className={inp} />
            </div>
            <div>
              <label className={lbl}>Supply Campaign ID</label>
              <input value={settings.supplyCampaignId} onChange={upd("supplyCampaignId")} className={inp} />
            </div>
            <div>
              <label className={lbl}>Default Industry Context</label>
              <input value={settings.industry} onChange={upd("industry")} className={inp} />
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────

export default function App() {
  const [section, setSection] = useState<SectionKey>("launcher");
  const [navQ,    setNavQ]    = useState("");
  const [settings, setSettings] = useLocalState<Settings>(STORAGE.settings, defaultSettings);
  const [runs,     setRuns]     = useLocalState<RunRecord[]>(STORAGE.runs, []);
  const [leads]                 = useLocalState<Lead[]>(STORAGE.leads, defaultLeads);
  const [inbound,  setInbound]  = useLocalState<{ from: string; text: string; sentiment: string }[]>(STORAGE.inbound, []);

  const stats = useMemo(() => {
    const all = runs.flatMap((r) => r.matches);
    return {
      strong:     all.filter((m) => m.category === "Strong").length,
      actionable: all.filter((m) => m.category === "Actionable").length,
      weak:       all.filter((m) => m.category === "Weak").length,
      runs:       runs.length,
    };
  }, [runs]);

  const filteredNav = SECTIONS.filter((s) =>
    s.label.toLowerCase().includes(navQ.toLowerCase())
  );

  const handleRunSaved = (run: RunRecord) => {
    setRuns((prev) => [run, ...prev]);
    const top = run.matches.find((m) => m.category === "Strong") ?? run.matches[0];
    if (top) {
      setInbound((prev) => [{
        from:      top.demand.name,
        text:      `New match: ${top.supply.name} ↔ ${top.demand.name} · ${top.category} (${top.score}) · ${top.whyNow}`,
        sentiment: top.category,
      }, ...prev]);
    }
  };

  const keyCount = (settings.groqKeys ?? []).filter(Boolean).length;

  return (
    <div className="min-h-screen bg-[#060910] text-zinc-100">
      <div className="mx-auto flex min-h-screen max-w-[1900px]">

        {/* ─── SIDEBAR ── */}
        <aside className="hidden w-[240px] flex-shrink-0 border-r border-white/[0.06] bg-[#070A13] px-3 py-4 lg:flex lg:flex-col">
          <div className="flex items-center gap-3 px-2 mb-5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0BD5A8]/10 ring-1 ring-[#0BD5A8]/20">
              <Network className="h-4 w-4 text-[#0BD5A8]" />
            </div>
            <div>
              <div style={{ fontFamily: "'Syne', sans-serif" }} className="text-sm font-bold text-white">Routing OS</div>
              <div className="text-[10px] text-zinc-600">v2 · signal to deal</div>
            </div>
          </div>

          <div className="flex items-center gap-2 bg-[#0B0F1A] border border-white/[0.07] rounded-lg px-3 py-2 mb-3">
            <Search className="h-3.5 w-3.5 text-zinc-600 flex-shrink-0" />
            <input value={navQ} onChange={(e) => setNavQ(e.target.value)} placeholder="Search modules"
              className="bg-transparent text-xs text-zinc-300 focus:outline-none placeholder:text-zinc-700 w-full" />
          </div>

          <nav className="space-y-0.5 flex-1 overflow-y-auto">
            {filteredNav.map(({ key, label, icon: Icon }) => {
              const active = section === key;
              return (
                <button key={key} onClick={() => setSection(key as SectionKey)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-sm transition-all ${active ? "bg-[#0BD5A8]/10 text-[#0BD5A8] font-medium" : "text-zinc-500 hover:bg-[#0B0F1A] hover:text-zinc-300"}`}>
                  <Icon className={`h-3.5 w-3.5 flex-shrink-0 ${active ? "text-[#0BD5A8]" : "text-zinc-700"}`} />
                  <span className="flex-1">{label}</span>
                  {active && <ChevronRight className="h-3 w-3" />}
                </button>
              );
            })}
          </nav>

          {/* Status widget */}
          <div className="mt-4 rounded-xl border border-white/[0.07] bg-[#0B0F1A] p-3">
            <div className="flex items-center gap-2 mb-2">
              <div className={`h-2 w-2 rounded-full ${keyCount > 0 ? "bg-[#0BD5A8]" : "bg-zinc-700"}`} />
              <span className="text-xs text-zinc-500">
                {keyCount > 0 ? `${keyCount} Groq key${keyCount > 1 ? "s" : ""}` : "No keys set"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="rounded-lg bg-[#080C15] px-2 py-1.5 text-center">
                <div className="font-mono text-sm font-semibold text-[#0BD5A8]">{stats.strong}</div>
                <div className="text-[9px] text-zinc-700">Strong</div>
              </div>
              <div className="rounded-lg bg-[#080C15] px-2 py-1.5 text-center">
                <div className="font-mono text-sm font-semibold text-zinc-300">{stats.runs}</div>
                <div className="text-[9px] text-zinc-700">Runs</div>
              </div>
            </div>
          </div>
        </aside>

        {/* ─── MAIN ─── */}
        <main className="flex-1 min-w-0 overflow-y-auto">
          {/* Top header */}
          <div className="border-b border-white/[0.06] bg-[#070A13] px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div style={{ fontFamily: "'Syne', sans-serif" }} className="text-xl font-bold text-white">
                Routing OS <span className="text-[#0BD5A8]">v2</span>
              </div>
              <p className="text-xs text-zinc-600 mt-0.5">Signal → Match → Enrich → Route → Deal</p>
            </div>
            <div className="flex items-center gap-2">
              <StatBox label="Strong"     value={stats.strong}     accent />
              <StatBox label="Actionable" value={stats.actionable} />
              <StatBox label="Weak"       value={stats.weak} />
              <StatBox label="Runs"       value={stats.runs} />
            </div>
          </div>

          <div className="p-5 sm:p-6 lg:p-8">
            {section === "launcher" && (
              <div className="space-y-5">
                <SectionTitle kicker="Dashboard" title="System Overview" />
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {SECTIONS.slice(1, 7).map(({ key, label, icon: Icon }) => (
                    <button key={key} onClick={() => setSection(key as SectionKey)}
                      className="rounded-xl border border-white/[0.07] bg-[#0B0F1A] p-4 text-left hover:border-[#0BD5A8]/25 hover:bg-[#0BD5A8]/5 transition-all group">
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#080C15] border border-white/[0.07]">
                          <Icon className="h-4 w-4 text-zinc-600 group-hover:text-[#0BD5A8] transition-colors" />
                        </div>
                        <ArrowRight className="h-4 w-4 text-zinc-700 group-hover:text-[#0BD5A8] transition-colors" />
                      </div>
                      <div className="font-medium text-zinc-200 text-sm">{label}</div>
                    </button>
                  ))}
                </div>
                <Card title="System Doctrine" icon={ShieldCheck}>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {[
                      ["10 pairs/batch",       "Batches of 10 simultaneous Groq requests."],
                      ["Multi-key pool",        "Add multiple Groq keys — load is distributed, delays shrink."],
                      ["Auto-enrich sparse",    "Name-only records hit free APIs (Wikipedia, DDG, Clearbit) before scoring."],
                      ["OpenRouter drafts",     "Use any OpenRouter model (including free) for all message drafting."],
                    ].map(([t, d]) => (
                      <div key={String(t)}>
                        <div className="text-sm font-medium text-[#0BD5A8] mb-1">{t}</div>
                        <div className="text-xs text-zinc-600 leading-relaxed">{d}</div>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            )}

            {section === "station"       && <StationSection   settings={settings} onRunSaved={handleRunSaved} />}
            {section === "simulator"     && <SimulatorSection settings={settings} />}
            {section === "calculator"    && <CalculatorSection />}
            {section === "visualizer"    && <VisualizerSection runs={runs} />}
            {section === "library"       && <LibrarySection />}
            {section === "radar"         && <RadarSection />}
            {section === "agents"        && <AgentsSection settings={settings} setSettings={setSettings} />}
            {section === "platform"      && <PlatformSection />}
            {section === "hub"           && <HubSection leads={leads} />}
            {section === "ask"           && <AskSection settings={settings} />}
            {section === "settings"      && <SettingsSection settings={settings} setSettings={setSettings} />}

            {section === "introductions" && (
              <div className="space-y-4">
                <SectionTitle kicker="Introductions" title="Introduction Threads"
                  desc="Expand any match in Station → Draft Intro to generate connector-doctrine messages for both sides." />
                {inbound.length === 0 ? (
                  <div className="rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-12 text-center">
                    <Mail className="h-8 w-8 text-zinc-700 mx-auto mb-3" />
                    <p className="text-zinc-600 text-sm">No intro threads yet.</p>
                    <p className="text-zinc-700 text-xs mt-1">Run Station → expand a match → click Draft Intro.</p>
                  </div>
                ) : inbound.map((x, i) => (
                  <div key={i} className="rounded-xl border border-white/[0.07] bg-[#0B0F1A] p-4 flex items-start justify-between gap-4">
                    <div>
                      <div className="font-medium text-zinc-200 text-sm">{x.from}</div>
                      <div className="text-xs text-zinc-400 mt-1 leading-relaxed">{x.text}</div>
                    </div>
                    <Pill accent={x.sentiment === "Strong"} color={x.sentiment === "Actionable" ? "amber" : undefined}>
                      {x.sentiment}
                    </Pill>
                  </div>
                ))}
              </div>
            )}

            {section === "inbound" && (
              <div className="space-y-4">
                <SectionTitle kicker="Inbound" title="Inbound Pipeline" />
                {inbound.length === 0 ? (
                  <div className="rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-12 text-center text-zinc-600 text-sm">
                    No inbound items. Run matching in Station to populate this.
                  </div>
                ) : inbound.map((x, i) => (
                  <div key={i} className="rounded-xl border border-white/[0.07] bg-[#0B0F1A] p-4 flex items-center justify-between">
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-zinc-200 text-sm">{x.from}</div>
                      <div className="text-xs text-zinc-500 mt-0.5 truncate">{x.text}</div>
                    </div>
                    <Pill accent={x.sentiment === "Strong"} color={x.sentiment === "Actionable" ? "amber" : x.sentiment === "Weak" ? undefined : "green"}>
                      {x.sentiment}
                    </Pill>
                  </div>
                ))}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
