import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

interface IntelResult {
  headlines: string[];
  signals:   string[];
  lastActivity: string;
}

function extractItems(xml: string, max = 3): Array<{ title: string; pubDate: string }> {
  const items: Array<{ title: string; pubDate: string }> = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null && items.length < max) {
    const block = match[1];
    const titleMatch   = block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
    const pubDateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    const title   = titleMatch?.[1]?.trim().replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"') ?? "";
    const pubDate = pubDateMatch?.[1]?.trim() ?? "";
    if (title) items.push({ title, pubDate });
  }
  return items;
}

async function fetchGoogleNews(company: string): Promise<Array<{ title: string; pubDate: string }>> {
  try {
    const q   = encodeURIComponent(company);
    const url = `https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`;
    const res = await fetch(url, {
      headers: { "User-Agent": "RoutingOS/2.0" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    return extractItems(xml, 3);
  } catch { return []; }
}

async function fetchBingNews(company: string): Promise<Array<{ title: string; pubDate: string }>> {
  try {
    const q   = encodeURIComponent(company);
    const url = `https://www.bing.com/news/search?q=${q}&format=RSS`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; RoutingOS/2.0)" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    return extractItems(xml, 3);
  } catch { return []; }
}

async function fetchGitHubOrgEvents(website: string): Promise<string[]> {
  try {
    // Extract domain prefix as potential org slug
    const domain = website.replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "");
    const orgSlug = domain.split(".")[0];
    if (!orgSlug || orgSlug.length < 2) return [];

    const url = `https://api.github.com/orgs/${orgSlug}/events?per_page=3`;
    const res = await fetch(url, {
      headers: { "User-Agent": "RoutingOS/2.0", Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const events = await res.json() as Array<{ type: string; repo?: { name: string }; created_at: string }>;
    if (!Array.isArray(events) || events.length === 0) return [];

    return events.map((ev) => {
      const repo = ev.repo?.name ?? orgSlug;
      const type = ev.type?.replace("Event", "") ?? "Activity";
      return `GitHub ${type} on ${repo}`;
    });
  } catch { return []; }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const result: IntelResult = { headlines: [], signals: [], lastActivity: new Date().toISOString() };

  try {
    const body = await req.json() as { name?: string; website?: string };
    const { name, website } = body;

    if (!name) {
      return NextResponse.json(result);
    }

    // Fetch news from Google and optionally Bing (fallback), plus GitHub in parallel
    const [googleItems, githubSignals] = await Promise.all([
      fetchGoogleNews(name),
      website ? fetchGitHubOrgEvents(website) : Promise.resolve([] as string[]),
    ]);

    let newsItems = googleItems;

    // Bing fallback if Google returns nothing
    if (newsItems.length === 0) {
      newsItems = await fetchBingNews(name);
    }

    result.headlines   = newsItems.map((i) => i.title);
    result.signals     = githubSignals;

    // Set lastActivity to the most recent pubDate from news, or now
    const latestDate = newsItems.find((i) => i.pubDate)?.pubDate;
    if (latestDate) {
      const parsed = new Date(latestDate);
      if (!isNaN(parsed.getTime())) {
        result.lastActivity = parsed.toISOString();
      }
    }

    return NextResponse.json(result);
  } catch {
    // Never throw — return whatever partial data we have
    return NextResponse.json(result);
  }
}
