"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { shell } = require("electron");

const CODE_DIR =
  process.env.SPOTLIGHT_CODE_DIR || path.join(os.homedir(), "OneDrive", "Desktop", "Code", "code");

function explorerActions() {
  return [
    {
      id: "action:explorer-open",
      kind: "action",
      title: "Open File Explorer",
      subtitle: "File Explorer",
      action: "open-explorer",
      score: 80,
    },
    {
      id: "action:new-folder-code",
      kind: "action",
      title: "New Folder in Code",
      subtitle: CODE_DIR,
      action: "new-folder-code",
      needsInput: true,
      inputPlaceholder: "Folder name",
      score: 79,
    },
    {
      id: "action:open-code",
      kind: "action",
      title: "Open Code Folder",
      subtitle: CODE_DIR,
      action: "open-path",
      target: CODE_DIR,
      score: 78,
    },
    {
      id: "action:open-desktop",
      kind: "action",
      title: "Open Desktop",
      subtitle: "File Explorer",
      action: "open-known",
      target: "desktop",
      score: 70,
    },
    {
      id: "action:open-downloads",
      kind: "action",
      title: "Open Downloads",
      subtitle: "File Explorer",
      action: "open-known",
      target: "downloads",
      score: 69,
    },
    {
      id: "action:open-documents",
      kind: "action",
      title: "Open Documents",
      subtitle: "File Explorer",
      action: "open-known",
      target: "documents",
      score: 68,
    },
  ];
}

function settingsActions() {
  return [
    {
      id: "action:settings-open",
      kind: "action",
      title: "Open Settings",
      subtitle: "Windows Settings",
      action: "open-uri",
      target: "ms-settings:",
      score: 70,
    },
    {
      id: "action:settings-display",
      kind: "action",
      title: "Display Settings",
      subtitle: "Windows Settings",
      action: "open-uri",
      target: "ms-settings:display",
      score: 66,
    },
    {
      id: "action:settings-bluetooth",
      kind: "action",
      title: "Bluetooth Settings",
      subtitle: "Windows Settings",
      action: "open-uri",
      target: "ms-settings:bluetooth",
      score: 65,
    },
    {
      id: "action:settings-wifi",
      kind: "action",
      title: "Wi-Fi Settings",
      subtitle: "Windows Settings",
      action: "open-uri",
      target: "ms-settings:network-wifi",
      score: 64,
    },
  ];
}

function actionsForApp(appItem) {
  const name = (appItem.title || "").toLowerCase();
  if (name.includes("file explorer") || name === "explorer" || name.includes("windows explorer")) {
    return explorerActions();
  }
  if (name === "settings" || name.includes("windows settings")) {
    return settingsActions();
  }
  return [];
}

function matchingActions(query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const pool = [...explorerActions(), ...settingsActions()];
  return pool.filter((item) => {
    const title = item.title.toLowerCase();
    if (title.startsWith(q)) return true;
    const words = `${item.title} ${item.subtitle}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    return words.some((word) => word.startsWith(q));
  });
}

function sanitizeFolderName(name) {
  return String(name || "")
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "")
    .replace(/[. ]+$/g, "");
}

async function openTarget(target) {
  const error = await shell.openPath(target);
  if (error) return { ok: false, error: `Could not open ${target}` };
  return { ok: true };
}

async function runAction(item, extra = {}) {
  try {
    switch (item.action) {
      case "open-explorer":
        return await openTarget("C:\\");
      case "open-path":
        return await openTarget(item.target);
      case "open-known": {
        const home = process.env.USERPROFILE || os.homedir();
        const map = {
          desktop: path.join(home, "OneDrive", "Desktop"),
          downloads: path.join(home, "Downloads"),
          documents: path.join(home, "OneDrive", "Documents"),
        };
        const fallback = {
          desktop: path.join(home, "Desktop"),
          downloads: path.join(home, "Downloads"),
          documents: path.join(home, "Documents"),
        };
        const target = fs.existsSync(map[item.target]) ? map[item.target] : fallback[item.target];
        return await openTarget(target);
      }
      case "open-uri":
        await shell.openExternal(item.target);
        return { ok: true };
      case "new-folder-code": {
        const folder = sanitizeFolderName(extra.input);
        if (!folder) return { ok: false, error: "Enter a folder name" };
        if (!fs.existsSync(CODE_DIR)) fs.mkdirSync(CODE_DIR, { recursive: true });
        const dest = path.join(CODE_DIR, folder);
        if (fs.existsSync(dest)) return { ok: false, error: "That folder already exists" };
        fs.mkdirSync(dest);
        await shell.openPath(CODE_DIR);
        return { ok: true, path: dest };
      }
      default:
        return { ok: false, error: "Unknown action" };
    }
  } catch (error) {
    return { ok: false, error: error?.message || "Action failed" };
  }
}

module.exports = {
  CODE_DIR,
  actionsForApp,
  matchingActions,
  explorerActions,
  runAction,
  sanitizeFolderName,
};
