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
  let qi = 0;
  for (let i = 0; i < t.length && qi < q.length; i += 1) {
    if (t[i] === q[qi]) qi += 1;
  }
  if (qi === q.length && q.length >= 2) return 42;
  return 0;
}

function rank(query, items, recents, kindBoost = 0) {
  const recentBoost = new Map(recents.map((id, i) => [id, 18 - i]));
  return items
    .map((item) => {
      const base = Math.max(scoreText(query, item.title), scoreText(query, item.subtitle) * 0.45);
      if (!base) return null;
      return {
        ...item,
        score: base + kindBoost + (recentBoost.get(item.id) || 0),
        actions: item.kind === "app" ? actionsForApp(item) : undefined,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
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

  const featuredNames = ["file explorer", "settings", "calculator", "notepad", "microsoft edge", "chrome"];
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
  if (!query) return "";
  const q = query.toLowerCase();
  const ranked = [...results].sort((a, b) => {
    const aStarts = a.title.toLowerCase().startsWith(q) ? 1 : 0;
    const bStarts = b.title.toLowerCase().startsWith(q) ? 1 : 0;
    if (aStarts !== bStarts) return bStarts - aStarts;
    if (a.kind === "app" && b.kind !== "app") return -1;
    if (b.kind === "app" && a.kind !== "app") return 1;
    return b.score - a.score;
  });
  const top = ranked.find((item) => item.title.toLowerCase().startsWith(q) && item.title.length > query.length);
  return top ? top.title.slice(query.length) : "";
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
  const actions = matchingActions(q).map((item) => ({ ...item, score: item.score + scoreText(q, item.title) }));
  if (/file explorer|explorer/.test(q.toLowerCase())) {
    for (const item of explorerActions()) {
      if (!actions.some((action) => action.id === item.id)) {
        actions.push({ ...item, score: item.score + 20 });
      }
    }
  }

  const merged = [...results, ...apps, ...actions, ...folders, ...files];
  const filtered =
    category === "all"
      ? merged
      : merged.filter((item) => {
          if (category === "apps") return item.kind === "app";
          if (category === "folders") return item.kind === "folder" || item.kind === "file";
          if (category === "actions") return item.kind === "action";
          if (category === "calc") return item.kind === "calc" || item.kind === "conversion";
          return true;
        });

  const deduped = [];
  const seen = new Set();
  for (const item of filtered.sort((a, b) => b.score - a.score)) {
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

module.exports = { search, suggestions, scoreText };
