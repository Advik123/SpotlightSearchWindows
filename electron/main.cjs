"use strict";

const {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  screen,
  desktopCapturer,
  Tray,
  Menu,
  nativeImage,
  clipboard,
  shell,
} = require("electron");
const fs = require("fs");
const path = require("path");
const { Indexer } = require("./indexer.cjs");
const { search } = require("./search.cjs");
const { runAction } = require("./actions.cjs");
const { spawn } = require("child_process");

const BAR_WIDTH = 680;
const PAD = 36;
const COLLAPSED_HEIGHT = 84;
const EXPANDED_HEIGHT = 508;

let win = null;
let tray = null;
let expanded = false;
let ignoreBlurUntil = 0;
const indexer = new Indexer();
const iconCache = new Map();

function recentsPath() {
  return path.join(app.getPath("userData"), "recents.json");
}

function loadRecents() {
  try {
    return JSON.parse(fs.readFileSync(recentsPath(), "utf8"));
  } catch {
    return [];
  }
}

function saveRecent(id) {
  if (!id) return;
  const next = [id, ...loadRecents().filter((item) => item !== id)].slice(0, 12);
  fs.writeFileSync(recentsPath(), JSON.stringify(next));
}

function trayIcon() {
  const svg = encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
      <circle cx="28" cy="28" r="16" fill="none" stroke="#ffffff" stroke-width="6"/>
      <path d="M40 40 L54 54" stroke="#ffffff" stroke-width="6" stroke-linecap="round"/>
    </svg>
  `);
  return nativeImage.createFromDataURL(`data:image/svg+xml;charset=utf-8,${svg}`).resize({ width: 16, height: 16 });
}

function layout() {
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  const width = BAR_WIDTH + PAD * 2;
  const height = (expanded ? EXPANDED_HEIGHT : COLLAPSED_HEIGHT) + PAD * 2;
  const x = Math.round(area.x + (area.width - width) / 2);
  const y = Math.round(area.y + area.height * 0.16);
  return { x, y, width, height, display };
}

async function capturePrimary() {
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor || 1;
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: {
      width: Math.round(display.size.width * scale),
      height: Math.round(display.size.height * scale),
    },
  });
  const match =
    sources.find((source) => String(source.display_id) === String(display.id)) ||
    sources[0];
  if (!match) return null;
  return {
    dataUrl: match.thumbnail.toDataURL(),
    display: {
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.size.width,
      height: display.size.height,
      scale,
    },
  };
}

async function iconFor(item) {
  const key = item.path || item.appId || item.id;
  if (!key) return null;
  if (iconCache.has(key)) return iconCache.get(key);

  const candidates = [];
  if (item.path && !item.path.startsWith("ms-")) candidates.push(item.path);
  if (item.appId) candidates.push(`shell:AppsFolder\\${item.appId}`);

  for (const candidate of candidates) {
    try {
      const image = await app.getFileIcon(candidate, { size: "large" });
      if (image && !image.isEmpty()) {
        const url = image.toDataURL();
        iconCache.set(key, url);
        return url;
      }
    } catch {
      // try next candidate
    }
  }
  iconCache.set(key, null);
  return null;
}

async function withIcons(results) {
  return Promise.all(
    results.map(async (item) => ({
      ...item,
      icon: item.kind === "calc" || item.kind === "conversion" ? null : await iconFor(item),
      actions: item.actions
        ? await Promise.all(item.actions.map(async (action) => ({ ...action, icon: await iconFor(item) })))
        : undefined,
    }))
  );
}

function createWindow() {
  const bounds = layout();
  win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    focusable: true,
    thickFrame: false,
    roundedCorners: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setMenuBarVisibility(false);

  const devUrl = "http://localhost:5173";
  if (!app.isPackaged) {
    win.loadURL(devUrl).catch(() => {
      win.loadFile(path.join(__dirname, "../dist/index.html"));
    });
  } else {
    win.loadFile(path.join(__dirname, "../dist/index.html"));
  }

  win.on("blur", () => {
    if (Date.now() < ignoreBlurUntil) return;
    hideSpotlight();
  });
}

async function showSpotlight() {
  if (!win) createWindow();
  expanded = false;
  const shot = await capturePrimary();
  const bounds = layout();
  win.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
  ignoreBlurUntil = Date.now() + 250;
  win.show();
  win.focus();
  win.webContents.send("spotlight:show", {
    screenshot: shot?.dataUrl || null,
    display: shot?.display || null,
    window: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
  });
}

function hideSpotlight() {
  if (!win || !win.isVisible()) return;
  win.webContents.send("spotlight:hide");
  setTimeout(() => {
    if (win && win.isVisible()) win.hide();
  }, 160);
}

function toggleSpotlight() {
  if (win && win.isVisible()) hideSpotlight();
  else showSpotlight();
}

async function launchItem(item) {
  if (item.launch === "uri" || (item.path && item.path.startsWith("ms-"))) {
    await shell.openExternal(item.path);
    return;
  }
  if (item.launch === "uwp" && item.appId) {
    spawn("explorer.exe", [`shell:AppsFolder\\${item.appId}`], {
      detached: true,
      stdio: "ignore",
    }).unref();
    return;
  }
  if (item.path) {
    const error = await shell.openPath(item.path);
    if (error && item.appId) {
      spawn("explorer.exe", [`shell:AppsFolder\\${item.appId}`], {
        detached: true,
        stdio: "ignore",
      }).unref();
    }
  }
}

function createTray() {
  tray = new Tray(trayIcon());
  tray.setToolTip("Spotlight  ·  Ctrl+Space");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Spotlight", click: () => showSpotlight() },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ])
  );
  tray.on("click", () => toggleSpotlight());
}

function registerIpc() {
  ipcMain.handle("spotlight:search", async (_event, query, category) => {
    if (!indexer.ready) await indexer.refresh();
    const payload = search(query, indexer, loadRecents(), category || "all");
    payload.results = await withIcons(payload.results);
    return payload;
  });

  ipcMain.handle("spotlight:activate", async (_event, item, extra = {}) => {
    if (!item) return { ok: false };
    if (item.kind === "calc" || item.kind === "conversion") {
      clipboard.writeText(item.copyText || item.title);
      hideSpotlight();
      return { ok: true, copied: true };
    }
    if (item.kind === "action" || item.action) {
      const result = await runAction(item, extra);
      if (result.ok) {
        saveRecent(item.id);
        hideSpotlight();
      }
      return result;
    }
    if (item.kind === "app" || item.kind === "folder" || item.kind === "file") {
      await launchItem(item);
      saveRecent(item.id);
      hideSpotlight();
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle("spotlight:hide", async () => {
    hideSpotlight();
  });

  ipcMain.handle("spotlight:set-expanded", async (_event, next) => {
    expanded = Boolean(next);
    if (!win) return;
    const bounds = layout();
    win.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
    return {
      window: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    };
  });

  ipcMain.handle("spotlight:copy", async (_event, text) => {
    clipboard.writeText(String(text || ""));
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => showSpotlight());

  app.whenReady().then(async () => {
    app.setAppUserModelId("com.sinha.spotlight");
    createWindow();
    createTray();
    registerIpc();
    indexer.refresh();

    const registered = globalShortcut.register("Control+Space", () => toggleSpotlight());
    if (!registered) {
      console.error("Could not register Ctrl+Space");
    }

    if (process.argv.includes("--show")) {
      setTimeout(() => showSpotlight(), 600);
    }
  });
}

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
});

app.on("window-all-closed", (event) => {
  event.preventDefault();
});
