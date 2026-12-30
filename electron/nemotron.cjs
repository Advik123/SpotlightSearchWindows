"use strict";

const DEFAULT_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";
const DEFAULT_BASE_URL = "https://integrate.api.nvidia.com/v1";

function apiKey() {
  return String(process.env.NVIDIA_API_KEY || "").trim();
}

function isConfigured() {
  return Boolean(apiKey());
}

function extractJson(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const start = candidate.indexOf("{");
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < candidate.length; i += 1) {
    const ch = candidate[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") depth += 1;
    if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(candidate.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function ghostFromCompletion(query, completion) {
  const q = String(query || "");
  const full = String(completion || "").trim();
  if (!q || !full) return "";
  if (full.toLowerCase().startsWith(q.toLowerCase()) && full.length > q.length) {
    return full.slice(q.length);
  }
  const words = full.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const match = words.find((word) => word.toLowerCase().startsWith(q.toLowerCase()) && word.length > q.length);
  return match ? match.slice(q.length) : "";
}

function findApp(name, apps) {
  const needle = String(name || "").trim().toLowerCase();
  if (!needle) return null;
  return (
    apps.find((app) => app.title.toLowerCase() === needle) ||
    apps.find((app) => app.title.toLowerCase().startsWith(needle)) ||
    apps.find((app) => app.title.toLowerCase().split(/[^a-z0-9]+/).includes(needle)) ||
    null
  );
}

function normalizeSuggestions(query, payload, apps = []) {
  const completion = String(payload?.completion || payload?.autocomplete || "").trim();
  const suggestions = Array.isArray(payload?.suggestions) ? payload.suggestions : [];
  const rows = [];
  const seen = new Set();
  const completedApp = findApp(completion, apps);

  for (const item of suggestions) {
    const title = String(item?.title || item?.text || item || "").trim();
    const app = findApp(title, apps) || findApp(item?.query, apps);
    if (!app) continue;
    const key = app.title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      ...app,
      subtitle: String(item?.subtitle || "Suggested app"),
      score: 64,
    });
    if (rows.length >= 4) break;
  }

  const ghostSource = completedApp ? completedApp.title : "";
  return {
    completion: ghostSource,
    ghost: ghostFromCompletion(query, ghostSource),
    suggestions: rows,
  };
}

async function suggest(query, context = {}, signal) {
  if (!isConfigured()) {
    return { ok: false, skipped: true, reason: "missing-key" };
  }

  const q = String(query || "").trim();
  if (q.length < 2) {
    return { ok: false, skipped: true, reason: "short-query" };
  }

  const apps = Array.isArray(context.apps) ? context.apps : [];
  const appNames = apps.map((app) => app.title).filter(Boolean);
  const localHits = (context.results || [])
    .slice(0, 8)
    .map((item) => `${item.kind}: ${item.title}`)
    .join("\n");

  const response = await fetch(`${process.env.NVIDIA_BASE_URL || DEFAULT_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    signal,
    body: JSON.stringify({
      model: process.env.NVIDIA_MODEL || DEFAULT_MODEL,
      temperature: 0.2,
      max_tokens: 220,
      stream: false,
      reasoning_effort: "none",
      messages: [
        {
          role: "system",
          content:
            "You help a Windows Spotlight launcher. Reply with JSON only, no markdown. " +
            'Schema: {"completion":"exact installed app name or empty","suggestions":[{"title":"exact installed app name","subtitle":"why this app"}]}. ' +
            "Only suggest apps from the installed app list. " +
            "completion must be an installed app whose name or a word in its name starts with the user's query, or empty. " +
            "Prefer commonly used apps such as Google Chrome over rare utilities when both match. " +
            "Do not invent generic phrase completions such as airports, websites, or products the user does not have. " +
            "If no installed app is a plausible match, return empty completion and an empty suggestions array.",
        },
        {
          role: "user",
          content:
            `Query: ${q}\nInstalled apps:\n${appNames.join("\n") || "(none)"}\nLocal hits:\n${localHits || "(none)"}`,
        },
      ],
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    return { ok: false, error: `NVIDIA API ${response.status}`, detail: detail.slice(0, 240) };
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content || "";
  const parsed = extractJson(content);
  if (!parsed) {
    return { ok: false, error: "Could not parse model response" };
  }

  return { ok: true, ...normalizeSuggestions(q, parsed, apps) };
}

module.exports = {
  isConfigured,
  suggest,
  extractJson,
  normalizeSuggestions,
  ghostFromCompletion,
  findApp,
};
