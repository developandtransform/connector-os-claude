import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

interface EnrichResult {
  name:        string;
  description: string;
  signals:     string[];
  industry?:   string;
  website?:    string;
  source:      string;
}

async function fetchDuckDuckGo(query: string): Promise<string | null> {
  try {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const resp = await fetch(url, { headers: { "User-Agent": "RoutingOS/2.0" }, signal: AbortSignal.timeout(5000) });
    if (!resp.ok) return null;
    const data = await resp.json() as { AbstractText?: string; Abstract?: string };
    return data.AbstractText || data.Abstract || null;
  } catch { return null; }
}

async function fetchWikipedia(name: string): Promise<string | null> {
  try {
    const title = encodeURIComponent(name.replace(/\s+/g, "_"));
    const url   = `https://en.wikipedia.org/api/rest_v1/page/summary/${title}`;
    const resp  = await fetch(url, { headers: { "User-Agent": "RoutingOS/2.0" }, signal: AbortSignal.timeout(5000) });
    if (!resp.ok) return null;
    const data = await resp.json() as { extract?: string; type?: string };
    if (data.type === "disambiguation") return null;
    return data.extract?.slice(0, 500) ?? null;
  } catch { return null; }
}

async function fetchClearbit(domain: string): Promise<{ description?: string; industry?: string } | null> {
  try {
    // Clearbit's free logo/name API can give us basic info
    const resp = await fetch(`https://autocomplete.clearbit.com/v1/companies/suggest?query=${encodeURIComponent(domain)}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!resp.ok) return null;
    const data = await resp.json() as Array<{ name?: string; domain?: string; industry?: string }>;
    if (data.length > 0) return { industry: data[0].industry };
    return null;
  } catch { return null; }
}

function inferSignals(description: string): string[] {
  const signals: string[] = [];
  if (/hire|hiring|recruit|talent|team/i.test(description))  signals.push("active hiring");
  if (/fund|raise|series|invest/i.test(description))         signals.push("funded/fundraising");
  if (/launch|release|ship|new product/i.test(description))  signals.push("product launch");
  if (/expand|grow|scale|enter.*market/i.test(description))  signals.push("expansion phase");
  if (/acqui|merge|partner/i.test(description))              signals.push("M&A / partnership");
  return signals;
}

function inferIndustry(name: string, description: string): string | undefined {
  const text = (name + " " + description).toLowerCase();
  if (/biotech|pharma|clinical|drug|medical device|life science/i.test(text)) return "Biotech";
  if (/saas|software|tech|platform|app|api|cloud|data|ai|ml|startup/i.test(text)) return "SaaS/Tech";
  if (/recruit|staffing|talent|headhunt|placement|search firm/i.test(text)) return "Recruitment";
  if (/wealth|invest|finance|fund|asset|advisor|capital/i.test(text)) return "Wealth/Finance";
  if (/real estate|property|realty/i.test(text)) return "Real Estate";
  if (/health|hospital|clinic|care/i.test(text)) return "Healthcare";
  if (/market|advertis|media|brand|agency/i.test(text)) return "Marketing/Media";
  return undefined;
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const body = await req.json() as { name: string; industry?: string; website?: string; description?: string };
    const { name, industry, website, description } = body;

    if (!name) {
      return NextResponse.json({ error: "name is required" }, { status: 400 });
    }

    // Try multiple free sources in parallel
    const [ddgText, wikiText, clearbitData] = await Promise.all([
      fetchDuckDuckGo(`${name} company`),
      fetchWikipedia(name),
      website ? fetchClearbit(website.replace(/^https?:\/\//, "").split("/")[0]) : Promise.resolve(null),
    ]);

    // Synthesize best description
    const enrichedDesc = wikiText ?? ddgText ?? description ?? "";
    const enrichedIndustry = clearbitData?.industry ?? inferIndustry(name, enrichedDesc) ?? industry;
    const enrichedSignals  = inferSignals(enrichedDesc);

    const source = wikiText ? "Wikipedia" : ddgText ? "DuckDuckGo" : clearbitData ? "Clearbit" : "Inferred";

    const result: EnrichResult = {
      name,
      description: enrichedDesc.slice(0, 600),
      signals:     enrichedSignals,
      industry:    enrichedIndustry,
      website,
      source,
    };

    return NextResponse.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Enrichment failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
