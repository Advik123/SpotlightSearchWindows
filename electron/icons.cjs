"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const cache = new Map();

function candidateFor(item) {
  if (!item) return null;
  if (item.iconPath) return item.iconPath;
  if (item.path && !String(item.path).startsWith("ms-")) return item.path;
  if (item.appId) return `shell:AppsFolder\\${item.appId}`;
  if (item.launch === "uri" && /settings/i.test(item.title || "")) {
    return "shell:AppsFolder\\windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel";
  }
  return null;
}

function extractIcons(paths) {
  const unique = [...new Set(paths.filter(Boolean))];
  const missing = unique.filter((item) => !cache.has(item));
  if (!missing.length) {
    return Promise.resolve(Object.fromEntries(unique.map((item) => [item, cache.get(item)])));
  }

  const inFile = path.join(os.tmpdir(), `spotlight-icons-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(inFile, JSON.stringify(missing));

  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "extract-icons.ps1"), "-InFile", inFile],
      { encoding: "utf8", maxBuffer: 20_000_000, windowsHide: true, timeout: 20000 },
      (err, stdout) => {
        try {
          fs.unlinkSync(inFile);
        } catch {
          // ignore temp cleanup
        }
        let parsed = {};
        if (!err && stdout) {
          try {
            parsed = JSON.parse(stdout);
          } catch {
            parsed = {};
          }
        }
        for (const item of missing) {
          cache.set(item, parsed[item] || null);
        }
        resolve(Object.fromEntries(unique.map((item) => [item, cache.get(item) || null])));
      }
    );
  });
}

async function withIcons(results) {
  const paths = [];
  for (const item of results) {
    const candidate = candidateFor(item);
    if (candidate) paths.push(candidate);
    if (item.actions) {
      for (const action of item.actions) {
        const actionCandidate = candidateFor(item) || candidateFor(action);
        if (actionCandidate) paths.push(actionCandidate);
      }
    }
  }
  const icons = await extractIcons(paths);
  return results.map((item) => {
    const icon = item.kind === "calc" || item.kind === "conversion" ? null : icons[candidateFor(item)] || null;
    return {
      ...item,
      icon,
      actions: item.actions
        ? item.actions.map((action) => ({ ...action, icon }))
        : undefined,
    };
  });
}

module.exports = { withIcons, candidateFor, extractIcons };
