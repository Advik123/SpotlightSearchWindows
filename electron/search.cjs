"use strict";

const { tryCalculate } = require("./calc.cjs");
const { tryConvert } = require("./units.cjs");
const { actionsForApp, matchingActions, explorerActions } = require("./actions.cjs");


function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
}

function scoreText(query, title) {
  const q = normalize(query);
  const t = normalize(title);
  if (!q) return 0;
  if (t === q) return 120;
  if (t.startsWith(q)) return 100 - Math.min(20, t.length - q.length);
  const words = t.split(/[^a-z0-9]+/).filter(Boolean);
  if (words.some((w) => w.startsWith(q))) return 86;
  if (t.includes(q)) return 70;
  return 0;
}

const POPULAR_APPS = [
  [/^google chrome$/, 48],
  [/^orcaslicer$/, 40],
  [/^microsoft edge$/, 34],
  [/^file explorer$/, 32],
  [/^settings$/, 28],
  [/^cursor$/, 22],
  [/^calculator$/, 20],
  [/^notepad$/, 18],
  [/^camera$/, 8],
  [/^clock$/, 6],
  [/^control panel$/, 8],
  [/^command prompt$/, 10],
  [/^character map$/, 2],
];

function popularityBoost(item) {
  if (!item || item.kind !== "app") return 0;
  const title = normalize(item.title);
  for (const [pattern, boost] of POPULAR_APPS) {
    if (pattern.test(title)) return boost;
  }
  return 0;
}

function matchClass(query, title) {
  const q = normalize(query);
  const t = normalize(title);
  if (!q || !t) return 0;
  if (t === q) return 4;
  if (t.startsWith(q)) return 3;
  const words = t.split(/[^a-z0-9]+/).filter(Boolean);
  if (words.some((word) => word.startsWith(q))) return 3;
  if (t.includes(q)) return 1;
  return 0;
}

function compareResults(query, a, b) {
  const aSpecial = a.kind === "calc" || a.kind === "conversion";
  const bSpecial = b.kind === "calc" || b.kind === "conversion";
  if (aSpecial !== bSpecial) return aSpecial ? -1 : 1;
  if (!aSpecial) {
    const classDelta = matchClass(query, b.title) - matchClass(query, a.title);
    if (classDelta) return classDelta;
  }
  return b.score - a.score || a.title.localeCompare(b.title);
}

function completionSuffix(query, title) {
  const q = String(query || "");
  const full = String(title || "");
  if (!q || !full) return "";
  if (full.toLowerCase().startsWith(q.toLowerCase()) && full.length > q.length) {
    return full.slice(q.length);
  }
  const words = full.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const match = words.find((word) => word.toLowerCase().startsWith(q.toLowerCase()) && word.length > q.length);
  return match ? match.slice(q.length) : "";
}

function rank(query, items, recents, kindBoost = 0) {
  const recentBoost = new Map(recents.map((id, i) => [id, 18 - i]));
  return items
    .map((item) => {
      const subtitleScore =
        item.kind === "file" || item.kind === "folder" || /^application$/i.test(String(item.subtitle || ""))
          ? 0
          : scoreText(query, item.subtitle) * 0.45;
      const base = Math.max(scoreText(query, item.title), subtitleScore);
      if (!base) return null;
      return {
        ...item,
        score: base + kindBoost + popularityBoost(item) + (recentBoost.get(item.id) || 0),
        actions: item.kind === "app" ? actionsForApp(item) : undefined,
      };
    })
    .filter(Boolean)
    .sort((a, b) => compareResults(query, a, b));
}

function suggestions(indexer, recents) {
  const recentItems = recents
    .map((id) => indexer.apps.find((app) => app.id === id) || indexer.entries.find((entry) => entry.id === id))
    .filter(Boolean)
    .slice(0, 5)
    .map((item, i) => ({
      ...item,
      score: 90 - i,
      subtitle: item.kind === "app" ? "Recent" : item.subtitle,
      actions: item.kind === "app" ? actionsForApp(item) : undefined,
    }));

  const featuredNames = ["file explorer", "settings", "calculator", "notepad", "microsoft edge", "google chrome"];
  const featured = featuredNames
    .map((name) => indexer.apps.find((app) => app.title.toLowerCase() === name))
    .filter(Boolean)
    .filter((app) => !recentItems.some((item) => item.id === app.id))
    .map((item, i) => ({
      ...item,
      score: 70 - i,
      subtitle: "Suggested",
      actions: actionsForApp(item),
    }));

  const actions = explorerActions()
    .slice(0, 2)
    .map((item) => ({ ...item, subtitle: "Action" }));

  return [...recentItems, ...featured, ...actions].slice(0, 8);
}

function ghostFor(query, results) {
  if (!query || query.length < 2 || !results.length) return "";
  const top = results.find((item) => item.kind !== "calc" && item.kind !== "conversion") || results[0];
  return completionSuffix(query, top.title);
}

function search(query, indexer, recents, category = "all") {
  const q = String(query || "").trim();
  if (!q) {
    return {
      query: q,
      ghost: "",
      results: suggestions(indexer, recents),
      mode: "suggestions",
    };
  }

  const results = [];
  const calc = tryCalculate(q);
  const conversion = tryConvert(q);
  if (calc) results.push(calc);
  if (conversion) results.push(conversion);

  const apps = rank(q, indexer.apps, recents, 12);
  const folders = rank(
    q,
    indexer.entries.filter((item) => item.kind === "folder"),
    recents,
    4
  );
  const files = rank(
    q,
    indexer.entries.filter((item) => item.kind === "file"),
    recents,
    0
  );
  const actions = matchingActions(q).map((item) => {
    const titleScore = scoreText(q, item.title);
    return {
      ...item,
      score: titleScore ? titleScore + 40 : scoreText(q, item.subtitle) * 0.35,
    };
  });
  if (/file explorer|explorer/.test(q.toLowerCase())) {
    for (const item of explorerActions()) {
      if (!actions.some((action) => action.id === item.id)) {
        actions.push({ ...item, score: scoreText(q, item.title) + 24 });
      }
    }
  }

  const merged = [...results, ...apps, ...actions, ...folders, ...files];
  const filtered =
    category === "all"
      ? merged
      : merged.filter((item) => {
          if (category === "apps") return item.kind === "app";
          if (category === "folders") return item.kind === "folder";
          if (category === "actions") return item.kind === "action";
          if (category === "calc") return item.kind === "calc" || item.kind === "conversion";
          return true;
        });

  const deduped = [];
  const seen = new Set();
  for (const item of filtered.sort((a, b) => compareResults(q, a, b))) {
    const key = `${item.kind}:${item.title.toLowerCase()}:${item.path || item.appId || item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
    if (deduped.length >= 12) break;
  }

  return {
    query: q,
    ghost: ghostFor(q, deduped),
    results: deduped,
    mode: "results",
  };
}

module.exports = { search, suggestions, scoreText, completionSuffix };
