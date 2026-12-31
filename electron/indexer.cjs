"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".svn",
  "appdata",
  "application data",
  "$recycle.bin",
  "windows",
  "program files",
  "program files (x86)",
  ".cursor",
  ".grok",
  "cache",
  "webcache",
  "tagame",
  "browser-profile",
  ".browser-profile",
  "gpucache",
  "code cache",
  "service worker",
  "indexeddb",
  "local storage",
  "session storage",
  "crashpad",
]);

const SKIP_FILE_NAMES = new Set([
  "lock",
  "log",
  "log.old",
  "current",
  "desktop.ini",
  "thumbs.db",
  "ehthumbs.db",
]);

const SKIP_FILE_EXTS = new Set([
  ".log",
  ".db",
  ".lock",
  ".tmp",
  ".temp",
  ".bak",
  ".sys",
  ".dll",
  ".pdb",
  ".pak",
  ".db-journal",
  ".db-wal",
  ".sqlite",
  ".sqlite3",
]);

function isAppProfileDir(dir) {
  const markers = ["Local State", "Last Version", "chrome_debug.log", "DevToolsActivePort"];
  return markers.some((marker) => exists(path.join(dir, marker)));
}

function shouldSkipDir(name, fullPath) {
  const lower = name.toLowerCase();
  if (lower.startsWith(".") || SKIP_DIRS.has(lower)) return true;
  if (lower.includes("cache") || lower.endsWith("_db")) return true;
  return Boolean(fullPath && isAppProfileDir(fullPath));
}

function shouldSkipFile(name) {
  const lower = name.toLowerCase();
  if (lower.startsWith(".")) return true;
  if (SKIP_FILE_NAMES.has(lower)) return true;
  if (SKIP_FILE_EXTS.has(path.extname(lower))) return true;
  return lower.endsWith(".db-journal") || lower.endsWith(".db-wal");
}

function exists(p) {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

// Walks are async on purpose: each readdir yields to the event loop, so a
// re-index never blocks the main thread (and the hotkey) for seconds.
async function walkFiles(root, { maxDepth = 4, foldersOnly = false, limit = 4000 } = {}) {
  const out = [];
  if (!exists(root)) return out;

  const stack = [{ dir: root, depth: 0 }];
  while (stack.length && out.length < limit) {
    const { dir, depth } = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (out.length >= limit) break;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (shouldSkipDir(entry.name, full)) continue;
        out.push({
          id: `folder:${full}`,
          kind: "folder",
          title: entry.name,
          subtitle: full,
          path: full,
        });
        if (depth < maxDepth) stack.push({ dir: full, depth: depth + 1 });
      } else if (!foldersOnly && entry.isFile()) {
        if (shouldSkipFile(entry.name)) continue;
        out.push({
          id: `file:${full}`,
          kind: "file",
          title: entry.name,
          subtitle: full,
          path: full,
        });
      }
    }
  }
  return out;
}

async function walkStartMenu(root, out) {
  if (!exists(root)) return;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (/\.(lnk|url|appref-ms)$/i.test(entry.name)) {
        const title = entry.name.replace(/\.(lnk|url|appref-ms)$/i, "");
        if (/uninstall/i.test(title)) continue;
        out.push({
          id: `app:${full}`,
          kind: "app",
          title,
          subtitle: "Application",
          path: full,
          launch: "path",
        });
      }
    }
  }
}

function getStartApps() {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-StartApps | ConvertTo-Json -Compress",
      ],
      { encoding: "utf8", maxBuffer: 12_000_000, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout);
          const list = Array.isArray(parsed) ? parsed : [parsed];
          resolve(
            list
              .filter((item) => item && item.Name && item.AppID)
              .map((item) => ({
                id: `start:${item.AppID}`,
                kind: "app",
                title: item.Name,
                subtitle: "Application",
                appId: item.AppID,
                path: null,
                launch: "uwp",
              }))
          );
        } catch {
          resolve([]);
        }
      }
    );
  });
}

function userRoots() {
  const home = os.homedir();
  const candidates = [
    path.join(home, "OneDrive", "Desktop"),
    path.join(home, "Desktop"),
    path.join(home, "OneDrive", "Documents"),
    path.join(home, "Documents"),
    path.join(home, "Downloads"),
    path.join(home, "OneDrive", "Desktop", "Code"),
  ];
  return [...new Set(candidates.filter(exists))];
}

function builtinApps() {
  const windir = process.env.WINDIR || "C:\\Windows";
  return [
    {
      id: "builtin:explorer",
      kind: "app",
      title: "File Explorer",
      subtitle: "Application",
      path: path.join(windir, "explorer.exe"),
      launch: "path",
    },
    {
      id: "builtin:settings",
      kind: "app",
      title: "Settings",
      subtitle: "Application",
      path: "ms-settings:",
      launch: "uri",
    },
    {
      id: "builtin:calc",
      kind: "app",
      title: "Calculator",
      subtitle: "Application",
      appId: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App",
      launch: "uwp",
    },
    {
      id: "builtin:notepad",
      kind: "app",
      title: "Notepad",
      subtitle: "Application",
      path: path.join(windir, "System32", "notepad.exe"),
      launch: "path",
    },
  ];
}

class Indexer {
  constructor() {
    this.apps = [];
    this.entries = [];
    this.ready = false;
    this.indexing = null;
  }

  async refresh() {
    if (this.indexing) return this.indexing;
    this.indexing = this.#rebuild().finally(() => {
      this.indexing = null;
    });
    return this.indexing;
  }

  async #rebuild() {
    const startMenuApps = [];
    await walkStartMenu(path.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu", "Programs"), startMenuApps);
    await walkStartMenu(path.join(process.env.PROGRAMDATA || "", "Microsoft", "Windows", "Start Menu", "Programs"), startMenuApps);
    await walkStartMenu(path.join(os.homedir(), "OneDrive", "Desktop"), startMenuApps);
    await walkStartMenu(path.join(os.homedir(), "Desktop"), startMenuApps);

    const uwp = await getStartApps();
    const byName = new Map();
    for (const app of [...builtinApps(), ...startMenuApps, ...uwp]) {
      const key = app.title.toLowerCase();
      if (!byName.has(key)) byName.set(key, app);
    }
    this.apps = [...byName.values()].sort((a, b) => a.title.localeCompare(b.title));

    const entries = [];
    for (const root of userRoots()) {
      entries.push(...(await walkFiles(root, { maxDepth: 5, limit: 3500 })));
    }
    const seen = new Set();
    this.entries = entries.filter((item) => {
      if (seen.has(item.path.toLowerCase())) return false;
      seen.add(item.path.toLowerCase());
      return true;
    });
    this.ready = true;
    return { apps: this.apps.length, entries: this.entries.length };
  }
}

module.exports = { Indexer };
