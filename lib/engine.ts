// â”€â”€â”€ Types â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export type Entity = {
  name: string;
  description: string;
  signals: string[];
  titles?: string[];
  location?: string;
  industry?: string;
  size?: string;
  website?: string;
  _enriched?: boolean;
  _sparse?: boolean;
};

export type MatchCategory = "Strong" | "Actionable" | "Weak";

export type MatchResult = {
  supply: Entity;
  demand: Entity;
  score: number;
  category: MatchCategory;
  bridge: string;
  opportunity: string;
  outcome: string;
  whyNow: string;
  brief: string;
  _error?: string;
  _keyUsed?: number;
};

export type RunRecord = {
  id: string;
  name: string;
  createdAt: string;
  strong: number;
  actionable: number;
  weak: number;
  matches: MatchResult[];
};

export type Lead = {
  name: string;
  title: string;
  company: string;
  industry: string;
  location: string;
  size: string;
  signals: string[];
};

export type EmailAPIConfig = {
  name: string;
  lookupUrl: string;
  lookupKey: string;
  lookupResponsePath: string;
  verifyUrl: string;
  verifyKey: string;
  verifyResponsePath: string;
};

export type Settings = {
  groqKeys: string[];          // multiple keys â†’ pool
  openrouterKey: string;
  openrouterModel: string;
  apolloKey: string;
  hunterKey: string;
  emailApis: EmailAPIConfig[];
  routingProvider: string;
  routingKey: string;
  demandCampaignId: string;
  supplyCampaignId: string;
  calendarLink: string;
  industry: string;
  model: string;
};

// â”€â”€â”€ Stop words â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const STOP = new Set([
  "the","and","for","with","from","that","this","into","are","was","were",
  "you","can","have","has","but","not","a","an","to","of","in","on","at",
  "by","as","is","it","or","be","we","us","our","its","all","also","more",
  "than","one","two","three","per","who","what","when","where","how","will",
  "would","could","should","their","they","then","been","some","new","may",
  "each","well","just","now","way","any","inc","llc","ltd","corp","co",
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
}

function uniq<T>(arr: T[]): T[] { return Array.from(new Set(arr)); }

// â”€â”€â”€ Sparse detection â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export function isSparse(e: Entity): boolean {
  const descLen = e.description?.trim().length ?? 0;
  const sigLen  = e.signals?.join("").trim().length ?? 0;
  return descLen < 30 && sigLen < 20;
}

// â”€â”€â”€ Local Scorer â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export function getCategory(score: number): MatchCategory {
  if (score >= 70) return "Strong";
  if (score >= 40) return "Actionable";
  return "Weak";
}

export function scorePair(supply: Entity, demand: Entity, context = ""): MatchResult {
  const sTokens = uniq(tokenize(
    [supply.name, supply.description, supply.industry, supply.size,
     ...(supply.titles ?? []), ...(supply.signals ?? [])].filter(Boolean).join(" ")
  ));
  const dTokens = uniq(tokenize(
    [demand.name, demand.description, demand.industry, demand.size,
     ...(demand.titles ?? []), ...(demand.signals ?? []), context].filter(Boolean).join(" ")
  ));

  const shared = dTokens.filter((t) => new Set(sTokens).has(t)).length;

  const signalBoost   = Math.min(28, demand.signals.length * 6 + (demand.signals.some((s) => /fund|raised|hiring|expansion|launch|Series|round/i.test(s)) ? 10 : 0));
  const industryBoost = Math.min(22, shared * 5);
  const capBoost      = Math.min(28, shared * 4 + (supply.description.length > 40 && demand.description.length > 40 ? 6 : 0));
  const sizeBoost     = /1-10|11-50|51-200|201-500|500\+/.test(String(supply.size ?? "")) && /1-10|11-50|51-200|201-500|500\+/.test(String(demand.size ?? "")) ? 10 : 5;
  const kwBoost       = Math.min(16, shared * 3);

  let score = Math.min(100, industryBoost + capBoost + signalBoost + sizeBoost + kwBoost);
  if (shared === 0 && !isSparse(supply) && !isSparse(demand)) score = Math.max(8, score - 20);

  const category  = getCategory(score);
  const bridge    = `${supply.name} covers the kind of ${demand.industry ?? "market"} need ${demand.name} is surfacing now.`;
  const opportunity = `A direct introduction can accelerate the current ${demand.signals[0] ?? "initiative"}.`;
  const outcome   = `${demand.name} gets a faster path to the right solution at the right time.`;
  const whyNow    = demand.signals.length ? `Signal: ${demand.signals[0]}.` : "No timing signal loaded.";
  const brief     = `${supply.name} and ${demand.name} align on industry, capability, and timing.`;

  return { supply, demand, score, category, bridge, opportunity, outcome, whyNow, brief };
}

// â”€â”€â”€ CSV / JSON Parser â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export function parseCSVText(raw: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines = raw.trim().replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").filter(Boolean);
  if (lines.length < 2) return { headers: [], rows: [] };

  const parseRow = (line: string): string[] => {
    const cols: string[] = [];
    let cur = "", inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"' && !inQ) { inQ = true; continue; }
      if (ch === '"' && inQ && line[i + 1] === '"') { cur += '"'; i++; continue; }
      if (ch === '"' && inQ) { inQ = false; continue; }
      if (ch === ',' && !inQ) { cols.push(cur.trim()); cur = ""; continue; }
      cur += ch;
    }
    cols.push(cur.trim());
    return cols;
  };

  const headers = parseRow(lines[0]);
  const rows = lines.slice(1).map((l) => {
    const vals = parseRow(l);
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => { obj[h] = vals[i] ?? ""; });
    return obj;
  });

  return { headers, rows };
}

export function parseJSONText(raw: string): Record<string, string>[] {
  try {
    const d = JSON.parse(raw);
    return Array.isArray(d) ? d : [d];
  } catch { return []; }
}

const FIELD_ALIASES: Record<string, string[]> = {
  name:        ["name","company_name","company","firm","org","organisation","organization","client","vendor","agency","startup"],
  description: ["description","desc","about","summary","bio","overview","profile","what_they_do","details"],
  signals:     ["signals","signal","trigger","triggers","event","events","news","intel","activity","update","updates"],
  industry:    ["industry","sector","vertical","type","category","space","niche","market"],
  location:    ["location","loc","country","city","region","geo","geography","based_in","hq","headquarters"],
  size:        ["size","headcount","employees","team_size","staff","team","people","workforce"],
  website:     ["website","web","url","domain","site","homepage","link"],
  titles:      ["titles","title","role","roles","personas","contact_roles","decision_makers"],
};

export function fuzzyMapField(key: string): keyof typeof FIELD_ALIASES | null {
  const kl = key.toLowerCase().replace(/[\s\-]/g, "_");
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    if (aliases.some((a) => kl === a || kl.includes(a) || a.includes(kl))) {
      return field as keyof typeof FIELD_ALIASES;
    }
  }
  return null;
}

export function normalizeRecord(row: Record<string, string>): Entity {
  const mapped: Partial<Record<keyof typeof FIELD_ALIASES, string>> = {};

  for (const [k, v] of Object.entries(row)) {
    const field = fuzzyMapField(k);
    if (field && !mapped[field]) mapped[field] = v;
  }

  // If nothing mapped to name, use first non-empty value
  if (!mapped.name) {
    const first = Object.values(row).find((v) => v.trim());
    mapped.name = first ?? "";
  }

  const entity: Entity = {
    name:        (mapped.name ?? "").trim(),
    description: (mapped.description ?? "").trim(),
    signals:     (mapped.signals ?? "").split(/[,;|]/).map((s) => s.trim()).filter(Boolean),
    industry:    mapped.industry?.trim() || undefined,
    location:    mapped.location?.trim() || undefined,
    size:        mapped.size?.trim() || undefined,
    website:     mapped.website?.trim() || undefined,
    titles:      mapped.titles ? mapped.titles.split(/[,;|]/).map((t) => t.trim()).filter(Boolean) : undefined,
  };

  entity._sparse = isSparse(entity);
  return entity;
}

// â”€â”€â”€ Copywriting: 4-line anatomy (connector playbook) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export const COPY_SYSTEM_PROMPT = `You are a connector copywriter following the exact doctrine from the Connector Copywriting Playbook.

Every message MUST follow the exact 4-line anatomy â€” no exceptions:

LINE 1 â€” CONTEXT OPENER: Start with "Noticed [company/agency] is..." or "Noticed [company] places/works with..."
  â†’ Reference something observable and real. NOT flattery. Shows you see real movement.

LINE 2 â€” MARKET FRICTION: Start with "I might be off base, but I'd guess..."
  â†’ Reflect a timing pattern or friction they already recognise. Hedge always. Never diagnose.
  â†’ Example: "...most of this is handled through [method] â€” which can make [instability]."

LINE 3 â€” ADJACENCY POSITIONING: Start with "I sometimes sit between..." or "I sometimes connect..."
  â†’ NEVER use "I help", "I offer", "I provide", "we specialize"
  â†’ Position yourself as already in the flow, not pitching from outside.

LINE 4 â€” CONFIRMATION CTA: End with "Is [X] a priority over the next 60â€“90 days, or is this more exploratory right now?"
  â†’ NOT a call request. NOT a demo ask. Confirms intent only.

NON-NEGOTIABLE RULES:
- Under 100 words total (5-7 sentences)
- First sentence = about THEM, not you
- Zero jargon, zero corporate speak, zero "synergies"
- Reference MARKET PATTERNS, never specific scraped data points ("I saw you posted 98 roles" = wrong)
- Hedge ALL assumptions: "I might be off base", "I'd guess", "in my experience"
- Sound like you already sit between deals â€” not like you're trying to get in
- No ownership language ("your pipeline", "my clients")
- Read it out loud â€” if it sounds stiff, rewrite it

OUTPUT: Return ONLY the message text. No labels, no explanations.`;

export function generateLocalMessage(entity: Entity, side: "supply" | "demand", industry: string): string {
  const name = entity.name || "your company";
  const ind  = entity.industry ?? industry ?? "your market";
  const sig  = entity.signals[0] ?? (side === "demand" ? "recent activity" : "recent mandate wins");

  if (side === "demand") {
    return `Noticed ${name} is entering an active growth phase recently.\n\nI might be off base, but I'd guess most of this is handled through a mix of internal teams and a few trusted suppliers â€” which can make timelines harder to predict when things accelerate.\n\nI sometimes connect teams opening new ${ind} conversations with suppliers already placing similar work, so things tend to move with less delay.\n\nIs scaling ${ind} capacity a priority over the next 60â€“90 days, or is this more exploratory right now?`;
  } else {
    return `Noticed ${name} places ${ind} solutions at companies in active growth cycles.\n\nI might be off base, but in my experience, most new mandates in this lane tend to come through referrals and retained relationships â€” which can create uneven flow across quarters.\n\nI sometimes sit between ${ind} suppliers and teams already starting live conversations, so activity tends to surface earlier and move more steadily.\n\nIs opening a few new client conversations a priority over the next 60â€“90 days, or is this more exploratory right now?`;
  }
}

export function generateReply(msg: string): string {
  const m = msg.toLowerCase();
  if (m.includes("price") || m.includes("cost") || m.includes("how much"))
    return "Worth a quick call so I can understand the fit before putting a number on it. What does the next 60â€“90 days look like for you?";
  if (m.includes("send") && (m.includes("info") || m.includes("deck") || m.includes("details")))
    return "Happy to share a short summary â€” the useful part is a quick fit check first. Are you actively looking to solve this now, or more exploratory?";
  if (m.includes("not interested") || m.includes("no thanks"))
    return "Totally fair. If the timing shifts, I'm here. What's the biggest constraint right now â€” timing, budget, or something else?";
  if (m.includes("who are you") || m.includes("what do you do"))
    return "I sit between two sides of a market and connect what already needs connecting. Right now I see a fit worth a quick look. Worth exploring?";
  if (m.includes("tell me more") || m.includes("more info") || m.includes("curious"))
    return "I can send a short overview, but the real value is a 15-min fit check. Is this a priority for you over the next 60â€“90 days?";
  if (m.includes("busy") || m.includes("timing") || m.includes("later"))
    return "Understood. What's the right window â€” next month, next quarter? I'll follow up then.";
  return "I'd keep the frame on fit and timing before anything else. Is this a live priority for you right now?";
}

// â”€â”€â”€ Defaults â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export const defaultDemand: Entity[] = [
  { name: "Aster Data",      description: "Fast-growing SaaS company scaling revenue and product orgs.",     signals: ["hiring 4 roles","raised Series B $24M"],    industry: "SaaS",        location: "US", size: "51-200" },
  { name: "Helix Bio",       description: "Biotech team expanding clinical operations and trial execution.", signals: ["clinical trial expansion","new BD hire"],    industry: "Biotech",     location: "US", size: "11-50" },
  { name: "Vertex Holdings", description: "Family office with a current liquidity planning moment.",         signals: ["Form 144 filed"],                            industry: "Wealth",      location: "US", size: "1-10" },
  { name: "NovaDesk",        description: "Workflow platform hiring sales and customer-success support.",    signals: ["new product launch","hiring SDRs"],          industry: "SaaS",        location: "EU", size: "51-200" },
];

export const defaultSupply: Entity[] = [
  { name: "Northstar Staffing", description: "Tech staffing placing engineers and revenue hires into funded startups.", signals: ["recent client win","expanded to West Coast"], industry: "Recruitment",     location: "US", size: "11-50",  titles: ["Founder","CEO"] },
  { name: "Catalyst CRO",       description: "Clinical research org supporting biotech execution and trials.",         signals: ["expanding study team"],                        industry: "Biotech Services", location: "US", size: "51-200", titles: ["CEO","BD"] },
  { name: "Summit Advisory",    description: "Boutique wealth advisory for founders and liquidity events.",            signals: ["advisor hiring"],                               industry: "Wealth",           location: "US", size: "1-10",   titles: ["Managing Partner"] },
  { name: "FlowWorks",          description: "Workflow software for content and creative teams.",                       signals: ["shipping v2"],                                  industry: "SaaS",             location: "EU", size: "11-50",  titles: ["Founder","Head of Growth"] },
];

export const defaultLeads: Lead[] = [
  { name: "J. Lee",    title: "Founder",          company: "Aster Data",         industry: "SaaS",        location: "US", size: "51-200", signals: ["hiring 4 roles","raised Series B"] },
  { name: "M. Patel",  title: "VP Talent",        company: "NovaDesk",           industry: "SaaS",        location: "EU", size: "51-200", signals: ["hiring SDRs"] },
  { name: "C. Brooks", title: "Managing Partner", company: "Summit Advisory",    industry: "Wealth",      location: "US", size: "1-10",   signals: ["advisor hiring"] },
  { name: "S. Chen",   title: "BD Lead",          company: "Helix Bio",          industry: "Biotech",     location: "US", size: "11-50",  signals: ["clinical trial expansion"] },
  { name: "A. Diaz",   title: "CEO",              company: "Northstar Staffing", industry: "Recruitment", location: "US", size: "11-50",  signals: ["recent client win"] },
];

export const defaultSettings: Settings = {
  groqKeys:           [],
  openrouterKey:      "",
  openrouterModel:    "nvidia/nemotron-super-49b-v1:free",
  apolloKey:          "",
  hunterKey:          "",
  emailApis:          [],
  routingProvider:    "Brevo",
  routingKey:         "",
  demandCampaignId:   "",
  supplyCampaignId:   "",
  calendarLink:       "",
  industry:           "Recruitment",
  model:              "llama-3.3-70b-versatile",
};

export const SAMPLE_SUPPLY_CSV = `name,description,signals,industry,location,size
Northstar Staffing,"Tech staffing placing engineers and revenue hires into funded startups","recent client win, expanded to West Coast",Recruitment,US,11-50
Catalyst CRO,"Clinical research org supporting biotech execution and trials","expanding study team",Biotech Services,US,51-200
Summit Advisory,"Boutique wealth advisory for founders and liquidity events","advisor hiring",Wealth,US,1-10
FlowWorks,"Workflow software for content and creative teams","shipping v2",SaaS,EU,11-50
`;

export const SAMPLE_DEMAND_CSV = `name,description,signals,industry,location,size
Aster Data,"Fast-growing SaaS company scaling revenue and product orgs","hiring 4 roles, raised Series B $24M",SaaS,US,51-200
Helix Bio,"Biotech team expanding clinical operations and trial execution","clinical trial expansion, new BD hire",Biotech,US,11-50
Vertex Holdings,"Family office at a liquidity planning moment","Form 144 filed",Wealth,US,1-10
NovaDesk,"Workflow platform hiring sales and customer-success support","new product launch, hiring SDRs",SaaS,EU,51-200
`;
