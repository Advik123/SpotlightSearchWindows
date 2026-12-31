"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "spotlight-test-"));
const codeDir = path.join(tmpRoot, "code");
process.env.SPOTLIGHT_CODE_DIR = codeDir;

let openPathError = "";
const electronStub = {
  shell: {
    openPath: async () => openPathError,
    openExternal: async () => {},
  },
  clipboard: { writeText() {} },
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "electron") return electronStub;
  return originalLoad.call(this, request, ...rest);
};

const { tryCalculate } = require("../electron/calc.cjs");
const { tryConvert } = require("../electron/units.cjs");
const { groupDigits } = require("../electron/numfmt.cjs");
const { search } = require("../electron/search.cjs");
const { runAction } = require("../electron/actions.cjs");

const calc = (query) => tryCalculate(query)?.copyText ?? null;
const convert = (query) => tryConvert(query)?.copyText ?? null;

test("groupDigits inserts separators only in the integer part", () => {
  assert.equal(groupDigits("1000000"), "1,000,000");
  assert.equal(groupDigits("-1234567.5"), "-1,234,567.5");
  assert.equal(groupDigits("0.0009765625"), "0.0009765625");
  assert.equal(groupDigits("1e-9"), "1e-9");
});

test("calculator respects precedence of unary minus and power", () => {
  assert.equal(calc("24*7"), "168");
  assert.equal(calc("2^3^2"), "512");
  assert.equal(calc("-2^2"), "-4");
  assert.equal(calc("2^-2"), "0.25");
  assert.equal(calc("2*-3"), "-6");
  assert.equal(calc("(2+3)*4"), "20");
});

test("calculator handles percent forms and modulo", () => {
  assert.equal(calc("15% of 80"), "12");
  assert.equal(calc("20%"), "0.2");
  assert.equal(calc("7%"), "0.07");
  assert.equal(calc("20% + 5"), "5.2");
  assert.equal(calc("10 % 3"), "1");
  assert.equal(calc("10%3"), "1");
});

test("calculator accepts the multiplication and division signs", () => {
  assert.equal(calc("2 × 3"), "6");
  assert.equal(calc("2 ÷ 4"), "0.5");
});

test("calculator shows large values without exponent notation", () => {
  assert.equal(calc("10^12"), "1000000000000");
  assert.equal(tryCalculate("10^12").title, "1,000,000,000,000");
  assert.equal(calc("1,000+1"), "1001");
});

test("calculator rejects invalid or non-math input", () => {
  assert.equal(calc("1/0"), null);
  assert.equal(calc("2 3 + 1"), null);
  assert.equal(calc("-2^2  10% 3"), null);
  assert.equal(calc("3 apples"), null);
  assert.equal(calc("42"), null);
});

test("unit conversions parse digits, commas and sq ft", () => {
  assert.equal(convert("72 f to c"), "22.222222 c");
  assert.equal(convert("10 km to miles"), "6.2137119 mi");
  assert.equal(convert("10 m2 to ft2"), "107.6391 ft2");
  assert.equal(convert("10 m² to ft²"), "107.6391 ft2");
  assert.equal(convert("10 sq ft to m2"), "0.9290304 m2");
  assert.equal(convert("1,000 g to kg"), "1 kg");
  assert.equal(convert("10 km to kg"), null);
});

test("unit conversions include weeks and years", () => {
  assert.equal(convert("1 week to days"), "7 d");
  assert.equal(convert("1 year to days"), "365.25 d");
});

test("large unit conversions are grouped", () => {
  assert.equal(tryConvert("1 tb to b").title, "1,099,511,600,000 b");
});

const fileDir = "C:\\Users\\me\\Documents";
const indexer = {
  apps: [
    { id: "app:chrome", kind: "app", title: "Google Chrome", subtitle: "Application", path: "chrome.lnk", launch: "path" },
    { id: "app:calc", kind: "app", title: "Calculator", subtitle: "Application", appId: "calc", launch: "uwp" },
    { id: "app:fe", kind: "app", title: "File Explorer", subtitle: "Application", path: "explorer.exe", launch: "path" },
    { id: "app:settings", kind: "app", title: "Settings", subtitle: "Application", path: "ms-settings:", launch: "uri" },
  ],
  entries: [
    { id: `file:${fileDir}\\Budget 2026.xlsx`, kind: "file", title: "Budget 2026.xlsx", subtitle: `${fileDir}\\Budget 2026.xlsx`, path: `${fileDir}\\Budget 2026.xlsx` },
    { id: `folder:${fileDir}\\Projects`, kind: "folder", title: "Projects", subtitle: `${fileDir}\\Projects`, path: `${fileDir}\\Projects` },
    { id: `file:${fileDir}\\notes.txt`, kind: "file", title: "notes.txt", subtitle: `${fileDir}\\notes.txt`, path: `${fileDir}\\notes.txt` },
  ],
};

test("Folders filter returns only folders", () => {
  const projects = search("projects", indexer, [], "folders");
  assert.ok(projects.results.length > 0);
  assert.ok(projects.results.every((item) => item.kind === "folder"));
  assert.equal(search("budget", indexer, [], "folders").results.length, 0);
});

test("path text does not match files or folders", () => {
  const results = search("documents", indexer, [], "all").results;
  assert.ok(results.every((item) => item.kind === "action"));
});

test("single-letter queries do not produce ghost text", () => {
  assert.equal(search("a", indexer, [], "all").ghost, "");
  assert.equal(search("ca", indexer, [], "all").ghost, "lculator");
});

test("empty query shows the featured apps as suggestions", () => {
  const suggestions = search("", indexer, [], "all").results;
  const chrome = suggestions.find((item) => item.title === "Google Chrome");
  assert.ok(chrome, "Google Chrome should be featured");
  assert.equal(chrome.subtitle, "Suggested");
});

test("New Folder in Code creates a sanitized folder under the configured directory", async () => {
  const result = await runAction({ action: "new-folder-code" }, { input: "  my<stuff>?. " });
  assert.equal(result.ok, true);
  assert.ok(fs.existsSync(path.join(codeDir, "mystuff")));
});

test("New Folder in Code reports duplicate and empty names", async () => {
  const duplicate = await runAction({ action: "new-folder-code" }, { input: "mystuff" });
  assert.deepEqual(duplicate, { ok: false, error: "That folder already exists" });
  const empty = await runAction({ action: "new-folder-code" }, { input: "   " });
  assert.deepEqual(empty, { ok: false, error: "Enter a folder name" });
});

test("a failed open is reported instead of thrown", async () => {
  openPathError = "no handler";
  try {
    const result = await runAction({ action: "open-path", target: codeDir });
    assert.equal(result.ok, false);
  } finally {
    openPathError = "";
  }
});
