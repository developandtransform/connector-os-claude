import type { Entity, MatchResult, MatchCategory } from "./engine";
import { tokenize, isSparse, getCategory } from "./engine";

export const CONCURRENCY    = 10;
export const BASE_DELAY_MS  = 5_000;   // 5s base (was 18s); scales with key pool
export const MAX_PER_SIDE   = 100;

export type Pair = { s: Entity; d: Entity };

// â”€â”€â”€ Key Pool â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export class GroqKeyPool {
  private keys: string[];
  private idx = 0;
  private rateLimitedUntil: number[] = [];

  constructor(keys: string[]) {
    this.keys = keys.filter(Boolean);
    this.rateLimitedUntil = this.keys.map(() => 0);
  }

  get size() { return this.keys.length; }

  next(): { key: string; index: number } | null {
    if (!this.keys.length) return null;
    const now = Date.now();
    // Find a non-rate-limited key
    for (let i = 0; i < this.keys.length; i++) {
      const j = (this.idx + i) % this.keys.length;
      if (this.rateLimitedUntil[j] <= now) {
        this.idx = (j + 1) % this.keys.length;
        return { key: this.keys[j], index: j };
      }
    }
    // All rate limited â€” use the one that unlocks soonest
    const earliest = this.rateLimitedUntil.indexOf(Math.min(...this.rateLimitedUntil));
    this.idx = (earliest + 1) % this.keys.length;
    return { key: this.keys[earliest], index: earliest };
  }

  markRateLimited(index: number, retryAfterMs = 20_000) {
    this.rateLimitedUntil[index] = Date.now() + retryAfterMs;
  }

  effectiveDelay(): number {
    // More keys = shorter delay between batches
    return Math.max(2_000, Math.floor(BASE_DELAY_MS / Math.max(1, this.keys.length)));
  }
}

// â”€â”€â”€ Groq API client â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

const MATCH_SYSTEM_PROMPT = `You are a B2B connector intelligence engine. Evaluate whether a supply company and a demand company should be introduced.

Evaluate on:
1. Industry alignment â€” compatible sectors?
2. Capability fit â€” can supply solve demand's specific problem right now?
3. Signal timing â€” is demand in active buying mode based on their signals?
4. Company scale compatibility â€” are these companies an appropriate size match?
5. Keyword & context overlap â€” genuine mutual relevance?

If data is sparse or limited, use what's available and make a reasonable inference. Never refuse to score.

Respond ONLY in valid JSON (no markdown, no explanation outside JSON):
{
  "confidence": <0-100 integer>,
  "category": "<Strong|Actionable|Weak>",
  "bridge": "<one sentence: how supply solves demand's need>",
  "opportunity": "<one sentence: what the intro enables>",
  "outcome": "<one sentence: what demand gains>",
  "whyNow": "<one sentence: timing signal>",
  "brief": "<one sentence: the core fit thesis>"
}

Strong = 70-100 (clear fit, route immediately)
Actionable = 40-69 (good fit, pursue this quarter)
Weak = 0-39 (possible future fit, no strong signal now)`;

function buildUserMessage(s: Entity, d: Entity, sCtx: string, dCtx: string): string {
  const fmt = (e: Entity, label: string) =>
    `${label} company: ${e.name}
${label} description: ${e.description || "(not provided â€” use name and industry to infer)"}
${label} signals: ${e.signals.join(", ") || "none"}
${label} industry: ${e.industry ?? "unknown"}
${label} location: ${e.location ?? "unknown"}
${label} size: ${e.size ?? "unknown"}
${label} website: ${e.website ?? "none"}
${label} context: ${label === "Supply" ? sCtx : dCtx}`;

  return `${fmt(s, "Supply")}\n\n${fmt(d, "Demand")}`;
}

async function scoreOnce(
  s: Entity, d: Entity, sCtx: string, dCtx: string,
  apiKey: string, model: string, keyIndex: number
): Promise<MatchResult> {
  const resp = await fetch(GROQ_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      max_tokens: 350,
      temperature: 0.15,
      messages: [
        { role: "system", content: MATCH_SYSTEM_PROMPT },
        { role: "user",   content: buildUserMessage(s, d, sCtx, dCtx) },
      ],
    }),
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    const msg = (err as { error?: { message?: string } })?.error?.message ?? `HTTP ${resp.status}`;
    throw Object.assign(new Error(msg), { status: resp.status });
  }

  const data = await resp.json();
  const text = (data.choices?.[0]?.message?.content ?? "").trim();

  let parsed: Record<string, unknown>;
  try {
    const clean = text.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim();
    parsed = JSON.parse(clean);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) parsed = JSON.parse(m[0]);
    else throw new Error("Could not parse Groq JSON response");
  }

  return {
    supply:      s,
    demand:      d,
    score:       Number(parsed.confidence ?? 0),
    category:    (String(parsed.category ?? "Weak")) as MatchCategory,
    bridge:      String(parsed.bridge ?? ""),
    opportunity: String(parsed.opportunity ?? ""),
    outcome:     String(parsed.outcome ?? ""),
    whyNow:      String(parsed.whyNow ?? parsed.why_now ?? ""),
    brief:       String(parsed.brief ?? ""),
    _keyUsed:    keyIndex,
  };
}

export async function scoreWithRetry(
  s: Entity, d: Entity, sCtx: string, dCtx: string,
  pool: GroqKeyPool, model: string,
  retries = 3
): Promise<MatchResult> {
  for (let attempt = 0; attempt < retries; attempt++) {
    const entry = pool.next();
    if (!entry) {
      return { supply: s, demand: d, score: 0, category: "Weak", bridge: "", opportunity: "", outcome: "", whyNow: "", brief: "", _error: "No Groq API keys configured" };
    }
    try {
      return await scoreOnce(s, d, sCtx, dCtx, entry.key, model, entry.index);
    } catch (e: unknown) {
      const err = e as { status?: number; message?: string };
      if (err?.status === 429) {
        pool.markRateLimited(entry.index, Math.pow(2, attempt + 1) * 3000);
        await sleep(1500);
        continue;
      }
      if (attempt === retries - 1) {
        return { supply: s, demand: d, score: 0, category: "Weak", bridge: "", opportunity: "", outcome: "", whyNow: "", brief: "", _error: err?.message ?? "Scoring failed" };
      }
      await sleep(500);
    }
  }
  return { supply: s, demand: d, score: 0, category: "Weak", bridge: "", opportunity: "", outcome: "", whyNow: "", brief: "", _error: "Max retries exceeded" };
}

// â”€â”€â”€ Smart Prefilter â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const INCOMPATIBLE_INDUSTRY_PAIRS: [string, string][] = [
  ["construction", "fintech"],
  ["mining",       "saas"],
  ["agriculture",  "fintech"],
  ["manufacturing","biotech"],
  ["real estate",  "biotech"],
  ["hospitality",  "fintech"],
  ["restaurant",   "saas"],
];

function industriesAreIncompatible(a: string, b: string): boolean {
  const al = a.toLowerCase();
  const bl = b.toLowerCase();
  return INCOMPATIBLE_INDUSTRY_PAIRS.some(
    ([x, y]) => (al.includes(x) && bl.includes(y)) || (al.includes(y) && bl.includes(x))
  );
}

export function smartPrefilter(
  supply: Entity[],
  demand: Entity[],
  supplyCtx: string,
  demandCtx: string
): { pass: Pair[]; skipped: number; reason: string } {
  const pass: Pair[] = [];
  let skipped = 0;

  for (const s of supply) {
    const sToks = new Set(tokenize(
      [s.name, s.description, s.industry ?? "", supplyCtx, ...(s.signals ?? [])].join(" ")
    ));

    for (const d of demand) {
      // Rule 1: Always pass sparse data â€” let Groq decide
      if (isSparse(s) || isSparse(d)) { pass.push({ s, d }); continue; }

      // Rule 2: Skip explicitly incompatible industries
      if (s.industry && d.industry && industriesAreIncompatible(s.industry, d.industry)) {
        skipped++; continue;
      }

      // Rule 3: Industry match = always pass
      if (s.industry && d.industry) {
        const si = s.industry.toLowerCase();
        const di = d.industry.toLowerCase();
        if (si === di || si.includes(di) || di.includes(si)) {
          pass.push({ s, d }); continue;
        }
      }

      // Rule 4: Token overlap â‰¥ 1 = pass
      const dToks = tokenize([d.name, d.description, d.industry ?? "", demandCtx, ...(d.signals ?? [])].join(" "));
      const overlap = dToks.filter((t) => sToks.has(t)).length;
      if (overlap >= 1) { pass.push({ s, d }); continue; }

      // Rule 5: Default pass if no strong reason to reject
      // (better to over-send than under-send)
      pass.push({ s, d });
    }
  }

  const total = supply.length * demand.length;
  const pct   = total > 0 ? Math.round((pass.length / total) * 100) : 0;
  const reason = `${pass.length}/${total} pairs (${pct}%) passed prefilter. ${skipped} incompatible-industry pairs skipped.`;

  return { pass, skipped, reason };
}

// â”€â”€â”€ Batch orchestrator â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export async function batchScore(
  pairs:      Pair[],
  supplyCtx:  string,
  demandCtx:  string,
  pool:       GroqKeyPool,
  model:      string,
  onProgress: (current: number, result: MatchResult) => void,
  abortRef:   React.MutableRefObject<boolean>
): Promise<void> {
  const delay = pool.effectiveDelay();

  for (let i = 0; i < pairs.length; i += CONCURRENCY) {
    if (abortRef.current) break;

    const batch = pairs.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(({ s, d }) => scoreWithRetry(s, d, supplyCtx, demandCtx, pool, model))
    );
    results.forEach((r, j) => onProgress(i + j + 1, r));

    if (i + CONCURRENCY < pairs.length && !abortRef.current) {
      await sleep(delay);
    }
  }
}

export function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}
