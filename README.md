# Routing OS v2

> Signal â†’ Match â†’ Enrich â†’ Route â†’ Deal

A full-stack B2B connector intelligence platform. Upload supply and demand datasets, run AI-powered matching, auto-enrich sparse data for free, draft connector messages using the 4-line anatomy, and manage the whole pipeline in one interface.

---

## Quick Start

```bash
unzip routing-os.zip && cd routing-os
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000)

Push to GitHub:
```bash
git init
git add .
git commit -m "Initial commit â€” Routing OS v2"
git remote add origin https://github.com/YOUR_USERNAME/routing-os.git
git push -u origin main
```

---

## Architecture

```
routing-os/
  app/
    page.tsx           â† Full single-file UI (2100+ lines, all 14 sections)
    layout.tsx         â† Syne + Inter fonts, metadata
    globals.css        â† Dark theme, teal (#0BD5A8), scroll styles
    api/
      enrich/route.ts  â† Free enrichment API (Wikipedia + DuckDuckGo + Clearbit)
  lib/
    engine.ts          â† Types, local scorer, CSV/JSON parser, normalizer, copywriting
    groq.ts            â† Groq key pool, batch scorer, smart prefilter
    openrouter.ts      â† OpenRouter client (message drafts, 7-gate analysis)
  package.json
  tailwind.config.ts
  next.config.mjs
  tsconfig.json
```

---

## How the Matching System Works

### 1. Data Ingestion

The system accepts supply and demand datasets in any of these formats:

- **CSV** with any column order â€” the auto-mapper detects fields using fuzzy alias matching
- **JSON array** â€” `[{"name": "Acme", "industry": "SaaS", ...}]`
- **Paste** â€” raw text, plain company names, or mixed format
- **Drag & drop** â€” .csv, .json, or .txt files

Recognised field aliases (any of these column names map to the right field):

| Field       | Recognised column names |
|-------------|------------------------|
| name        | name, company_name, company, firm, org, client, vendor, startup |
| description | description, desc, about, summary, bio, overview, profile |
| signals     | signals, signal, trigger, event, news, intel, activity, update |
| industry    | industry, sector, vertical, type, category, space, niche |
| location    | location, loc, country, city, region, geo, hq, headquarters |
| size        | size, headcount, employees, team_size, staff, workforce |
| website     | website, web, url, domain, site, homepage, link |
| titles      | titles, title, role, personas, contact_roles, decision_makers |

If nothing maps to `name`, the system uses the first non-empty value in each row.

---

### 2. Sparse Data Auto-Enrichment (Free)

When a record has fewer than 30 characters of description **and** fewer than 20 characters of signals, it is flagged as **sparse** (`_sparse: true`).

Sparse records are automatically enriched via three free sources before scoring:

**Source 1 â€” Wikipedia REST API**
```
GET https://en.wikipedia.org/api/rest_v1/page/summary/{company_name}
```
Returns a plain-text extract up to 500 characters. Skipped for disambiguation pages.

**Source 2 â€” DuckDuckGo Instant Answer API**
```
GET https://api.duckduckgo.com/?q={company_name}+company&format=json
```
Returns the `AbstractText` field (short paragraph-level description).

**Source 3 â€” Clearbit Autocomplete**
```
GET https://autocomplete.clearbit.com/v1/companies/suggest?query={domain}
```
Returns basic metadata including industry classification.

After enrichment, the system also **infers signals** from the enriched description using keyword patterns:

| Pattern | Inferred Signal |
|---------|----------------|
| hire / hiring / recruit / talent | active hiring |
| fund / raise / series / invest | funded/fundraising |
| launch / release / ship | product launch |
| expand / grow / scale | expansion phase |
| acqui / merge / partner | M&A / partnership |

And infers **industry** from name + description if not provided:

| Pattern | Industry |
|---------|---------|
| biotech / pharma / clinical | Biotech |
| saas / software / tech / platform / api / cloud | SaaS/Tech |
| recruit / staffing / talent / placement | Recruitment |
| wealth / invest / fund / advisor / capital | Wealth/Finance |

Enrichment results are cached in `localStorage` â€” subsequent runs reuse cached data instantly.

---

### 3. Smart Prefilter

Before sending pairs to the Groq API, the prefilter eliminates pairs that are clearly incompatible, to avoid wasting API calls.

**Prefilter logic (in order):**

1. **Always pass sparse records** â€” if either entity has limited data, skip prefiltering entirely and let Groq make the call. It's better to score a weak match than to skip something that might be relevant.

2. **Industry incompatibility veto** â€” hardcoded pairs of industries that are structurally incompatible (e.g. construction Ã— fintech, mining Ã— SaaS, restaurant Ã— SaaS) are eliminated.

3. **Direct industry match** â€” if supply and demand share the same industry string (exact, prefix, or substring), the pair always passes.

4. **Token overlap â‰¥ 1** â€” the system tokenises all text fields (name, description, industry, signals, context) and removes stop words. If at least 1 meaningful token overlaps, the pair passes.

5. **Default pass** â€” if none of the above rules produce a skip, the pair passes. The design philosophy is: **over-send to Groq rather than under-send**. A missed strong match is worse than an extra weak one.

For a 100 Ã— 100 dataset, a typical prefilter pass rate is 70â€“95%. The exact number and reason is shown in the Station UI.

---

### 4. Groq AI Scoring

Every pair that passes prefilter is sent to Groq for AI scoring.

**API:** `POST https://api.groq.com/openai/v1/chat/completions`

**Default model:** `llama-3.3-70b-versatile`

**Available models:**
- `llama-3.3-70b-versatile` (recommended)
- `llama-3.1-70b-versatile`
- `mixtral-8x7b-32768`
- `llama-3.1-8b-instant` (fastest, lower quality)

**System prompt instructs the model to evaluate five dimensions:**

| Dimension | What it checks |
|-----------|---------------|
| Industry alignment | Are the sectors compatible? (e.g. Recruitment Ã— SaaS/Tech = strong) |
| Capability fit | Can the supply company solve the demand company's specific current problem? |
| Signal timing | Is demand in active buying mode based on their signals? (hiring, funding, expansion) |
| Company scale compatibility | Are these companies an appropriate size match? |
| Keyword & context overlap | Is there genuine mutual relevance in the descriptions and context? |

**Response format** (strict JSON, no markdown):
```json
{
  "confidence": 78,
  "category": "Strong",
  "bridge": "Northstar Staffing covers the engineering hiring need Aster Data is scaling into now.",
  "opportunity": "A direct introduction can accelerate their current 4-role search.",
  "outcome": "Aster Data gets a faster path to vetted technical talent.",
  "whyNow": "Signal: raised Series B $24M â€” headcount expansion imminent.",
  "brief": "Northstar and Aster align on funded-stage tech hiring at exactly the right moment."
}
```

**Categories:**
- **Strong (70â€“100):** Clear fit. Route immediately.
- **Actionable (40â€“69):** Good fit. Pursue this quarter.
- **Weak (0â€“39):** Possible future fit. No strong timing signal now.

---

### 5. Multi-Key Pool & Batch Orchestration

**Batch size:** 10 pairs per batch (concurrent `Promise.all`)

**Rate limiting:** Groq free tier allows approximately 30 requests/minute per key. The system manages this automatically:

| Keys | Batch delay | Effective throughput |
|------|-------------|---------------------|
| 1    | ~5s         | ~90 pairs/min |
| 2    | ~2.5s       | ~180 pairs/min |
| 3    | ~1.7s       | ~270 pairs/min |
| 5+   | ~1s (floor) | ~450+ pairs/min |

The `GroqKeyPool` class round-robins across keys and marks individual keys as rate-limited (with exponential back-off) when a 429 is received. Other keys continue scoring while the limited key recovers.

**Retry logic:** Each pair retries up to 3 times on 429. Exponential back-off: 3s â†’ 6s â†’ 12s. After max retries, the pair is returned with `_error` set and `score: 0`.

---

### 6. Local Fallback Scorer

When no Groq key is set, the local scorer runs instantly (no API calls, no latency).

**Local scoring formula:**

```
score = industryBoost + capabilityBoost + signalBoost + sizeBoost + keywordBoost

industryBoost   = min(22, shared_token_count Ã— 5)
capabilityBoost = min(28, shared_token_count Ã— 4 + description_depth_bonus)
signalBoost     = min(28, signal_count Ã— 6 + active_signal_keyword_bonus)
sizeBoost       = 10 if both have valid size, else 5
keywordBoost    = min(16, shared_token_count Ã— 3)

penalty         = -20 if zero token overlap and neither entity is sparse
final           = clamp(score, 0, 100)
```

Active signal keywords that add +10 to signalBoost: `fund`, `raised`, `hiring`, `expansion`, `launch`, `Series`, `round`.

Local scores are directionally correct but less nuanced than AI scores. They are useful for instant prototyping before adding a Groq key.

---

### 7. Live Match Matrix

During Groq AI scoring, a full-screen matrix overlay shows real-time progress:

- Rows = supply companies (up to 20 shown; all scored in background)
- Columns = demand companies (up to 20 shown)
- Cells animate from **pending** â†’ **scoring** â†’ colour-coded result
- Strong = teal, Actionable = amber, Weak = grey, Error = red
- Live counters for Strong / Actionable / Weak as scoring progresses
- Shows which Groq key handled each pair (key index visible in expanded result cards)

---

### 8. OpenRouter (Message Drafting)

OpenRouter is used exclusively for **message drafting and analysis**. Matching always uses Groq.

**API:** `POST https://openrouter.ai/api/v1/chat/completions`

**Default free model:** `nvidia/nemotron-super-49b-v1:free`

You can paste any OpenRouter model string. Free models end in `:free`. Examples:
```
nvidia/nemotron-super-49b-v1:free
meta-llama/llama-3.3-70b-instruct:free
google/gemma-3-27b-it:free
deepseek/deepseek-r1-distill-llama-70b:free
mistralai/mistral-7b-instruct:free
qwen/qwen-2.5-72b-instruct:free
```

**OpenRouter is used for:**
- Generating connector outreach messages (Simulator)
- Drafting intro emails for matched pairs (Station â†’ Match Card)
- Analysing prospect replies through the 7 gates
- Answering doctrine questions (Ask Routing OS)

When no OpenRouter key is set, all of the above fall back to local template generation using the 4-line anatomy rules built into `lib/engine.ts`.

---

## The 4-Line Anatomy (Connector Copywriting)

Every message drafted by Routing OS follows the exact 4-line anatomy from the connector playbook:

**LINE 1 â€” CONTEXT OPENER**
> "Noticed [company] is [observable market activity]."

Reference something real and observable. Never flattery. Never guessing their internal process.

**LINE 2 â€” MARKET FRICTION**
> "I might be off base, but I'd guess most of this is handled through [method] â€” which can make [instability]."

Hedge always. Reference market-level patterns, not specific scraped data points. You don't diagnose â€” you reflect.

**LINE 3 â€” ADJACENCY POSITIONING**
> "I sometimes sit between [supply type] and [demand type] already in motion, so [outcome]."

Never use "I help", "I offer", "we provide", "we specialize". You are already in the flow â€” not pitching from outside it.

**LINE 4 â€” CONFIRMATION CTA**
> "Is [X] a priority over the next 60â€“90 days, or is this more exploratory right now?"

Not a call request. Not a demo ask. Confirms intent and qualifies in one sentence.

**Hard rules:**
- Under 100 words (5â€“7 sentences)
- First sentence = about them, not you
- Zero jargon, zero corporate speak
- Hedge all assumptions
- Reference market patterns, not scraped data points

---

## Settings Reference

### Groq API Keys (pool)
Add multiple keys. Each key is a string starting with `gsk_`. Keys rotate round-robin; rate-limited keys are skipped temporarily. Get free keys at [console.groq.com](https://console.groq.com).

### OpenRouter Key + Model
Single key (starts `sk-or-`). Paste any model ID from [openrouter.ai/models](https://openrouter.ai/models). Free models are marked `:free`.

### Email APIs
- **Apollo key** â€” used in Email Agents â†’ Lookup
- **Hunter key** â€” used in Email Agents â†’ Verify
- **Custom APIs** â€” configure any REST endpoint with `{name}`, `{domain}`, `{email}`, `{key}` placeholders and dot-notation response paths

### Routing Providers
Configure your outreach platform (Brevo, Instantly, Lemlist, Smartlead, SMTP) with API key and campaign IDs for automated routing.

---

## Data Formats

### Minimum viable CSV (name only)
```csv
name
Acme Corp
Northstar Staffing
Helix Bio
```
The system enriches missing fields automatically via free APIs.

### Full CSV
```csv
name,description,signals,industry,location,size,website
Northstar Staffing,"Tech staffing placing engineers into funded startups","recent client win, expanded to West Coast",Recruitment,US,11-50,northstarstaffing.com
```

### JSON array
```json
[
  {
    "company_name": "Acme Corp",
    "about": "B2B SaaS for finance teams",
    "news": "raised Series B, hiring 5 engineers",
    "sector": "SaaS",
    "geo": "US",
    "headcount": "51-200"
  }
]
```

Note: column names are fuzzy-matched â€” `company_name`, `about`, `news`, `sector`, `geo`, `headcount` all map correctly.

---

## Performance Reference

| Scenario | Setup | Time |
|---|---|---|
| 10 Ã— 10 (100 pairs) | 1 Groq key, local prefilter | ~2â€“3 min |
| 10 Ã— 10 (100 pairs) | 3 Groq keys | ~1 min |
| 50 Ã— 50 (2,500 pairs) | 1 Groq key, 70% prefilter pass | ~30 min |
| 50 Ã— 50 (2,500 pairs) | 5 Groq keys | ~7 min |
| 100 Ã— 100 (10,000 pairs) | 1 Groq key | ~2â€“3 hrs |
| 100 Ã— 100 (10,000 pairs) | 5 Groq keys | ~25â€“30 min |
| Any size | Local scorer | Instant |

Tip: For large datasets (100Ã—100), use 3â€“5 Groq keys and run overnight. The live matrix shows progress and auto-resumes after rate-limit pauses.

---

## GitHub Push Checklist

```bash
# 1. From the unzipped folder
cd routing-os

# 2. Install dependencies
npm install

# 3. Type check (should pass clean)
npm run typecheck

# 4. Create repo on GitHub, then:
git init
git add .
git commit -m "feat: Routing OS v2 â€” multi-key Groq pool, live matrix, OpenRouter, free enrichment"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/routing-os.git
git push -u origin main
```

The `.git` folder with initial commit is included in the zip.

---

## Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 14 (App Router) |
| Language | TypeScript 5 |
| Styling | Tailwind CSS v3 |
| Icons | Lucide React |
| Fonts | Syne (headings) + Inter (body) |
| AI Matching | Groq API (llama-3.3-70b-versatile) |
| AI Drafting | OpenRouter (any model, free tier supported) |
| Enrichment | Wikipedia REST + DuckDuckGo Instant Answer + Clearbit Autocomplete |
| Storage | localStorage (settings, run history, enrichment cache) |
| Deployment | Vercel / any Node.js host (Next.js standalone output) |
