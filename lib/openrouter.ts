import { COPY_SYSTEM_PROMPT } from "./engine";
import type { Entity, MatchResult } from "./engine";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

export const FREE_MODELS = [
  { id: "nvidia/nemotron-super-49b-v1:free",           label: "NVIDIA Nemotron 49B (free)" },
  { id: "meta-llama/llama-3.3-70b-instruct:free",      label: "Llama 3.3 70B (free)" },
  { id: "google/gemma-3-27b-it:free",                  label: "Gemma 3 27B (free)" },
  { id: "deepseek/deepseek-r1-distill-llama-70b:free", label: "DeepSeek R1 Distill 70B (free)" },
  { id: "mistralai/mistral-7b-instruct:free",           label: "Mistral 7B (free)" },
  { id: "qwen/qwen-2.5-72b-instruct:free",             label: "Qwen 2.5 72B (free)" },
];

export async function generateMessageOR(
  prompt: string,
  apiKey: string,
  model: string
): Promise<string> {
  const resp = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      "Content-Type":  "application/json",
      "Authorization": `Bearer ${apiKey}`,
      "HTTP-Referer":  "https://routing-os.app",
      "X-Title":       "Routing OS",
    },
    body: JSON.stringify({
      model,
      max_tokens: 350,
      temperature: 0.4,
      messages: [
        { role: "system", content: COPY_SYSTEM_PROMPT },
        { role: "user",   content: prompt },
      ],
    }),
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    const msg = (err as { error?: { message?: string } })?.error?.message ?? `HTTP ${resp.status}`;
    throw new Error(`OpenRouter: ${msg}`);
  }

  const data = await resp.json();
  return (data.choices?.[0]?.message?.content ?? "").trim();
}

export async function draftConnectorMessage(
  entity: Entity,
  side: "supply" | "demand",
  matchContext: string,
  apiKey: string,
  model: string
): Promise<string> {
  const roleLabel = side === "supply" ? "supply-side (recruiter/agency/vendor)" : "demand-side (hiring company/buyer)";

  const prompt = `Write a connector outreach message to this ${roleLabel} company.

Company: ${entity.name}
Industry: ${entity.industry ?? "unknown"}
Description: ${entity.description || "(limited data â€” infer from name and industry)"}
Signals: ${entity.signals.join(", ") || "none available"}
Context: ${matchContext || "general connector outreach"}

Write the ${side === "demand" ? "demand side" : "supply side"} message following the exact 4-line anatomy.
Remember: market-level framing, not specific scraped data points. Under 100 words.`;

  return generateMessageOR(prompt, apiKey, model);
}

export async function draftMatchIntro(
  match: MatchResult,
  side: "supply" | "demand",
  apiKey: string,
  model: string
): Promise<string> {
  const entity  = side === "supply" ? match.supply  : match.demand;
  const other   = side === "supply" ? match.demand  : match.supply;

  const prompt = `Draft a connector intro email from the operator to ${entity.name}.

The operator is introducing ${entity.name} (${side} side) to ${other.name} (${side === "supply" ? "demand" : "supply"} side).

Match context:
- Bridge: ${match.bridge}
- Why now: ${match.whyNow}
- Score: ${match.score}/100 (${match.category})

Write an intro message to ${entity.name} following the 4-line anatomy.
Keep it under 80 words. Position the intro as a live market fit, not a pitch.`;

  return generateMessageOR(prompt, apiKey, model);
}

export async function analyzeReplyOR(
  reply: string,
  apiKey: string,
  model: string
): Promise<string> {
  const prompt = `A prospect replied to a connector outreach with: "${reply}"

Analyse this reply through the 7 gates (Animus, Ego, Sx, Shadow, Anima, Magician, Self) and suggest the best connector response.

Follow the connector copywriting rules:
- Hedge your response
- Keep it under 50 words
- Confirm intent, don't push for a call immediately
- Sound like you're already in the flow

Return ONLY the suggested reply text.`;

  return generateMessageOR(prompt, apiKey, model);
}
