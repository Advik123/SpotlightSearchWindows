"use strict";

const { groupDigits } = require("./numfmt.cjs");

const FUNCTIONS = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  log: Math.log10,
  ln: Math.log,
  exp: Math.exp,
};

const CONSTANTS = {
  pi: Math.PI,
  e: Math.E,
};

function looksLikeMath(query) {
  const q = query.trim();
  if (!q) return false;
  if (/[a-zA-Z]/.test(q) && !/(sqrt|abs|round|floor|ceil|sin|cos|tan|asin|acos|atan|log|ln|exp|pi|of)\b/i.test(q)) {
    return false;
  }
  return /[\dπ]|pi\b/i.test(q) && /[+\-*/%^()×÷]|sqrt|sin|cos|tan|log|ln|abs|round|of\b/i.test(q);
}

function preprocess(input) {
  return input
    .trim()
    .replace(/,/g, "")
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/π/g, "pi")
    .replace(/(\d+(?:\.\d+)?)\s*%\s*of\s*/gi, "($1/100)*")
    .replace(/(\d+(?:\.\d+)?)\s*%(?=\s*(?:$|[)+\-*/^]))/g, "($1/100)");
}

function tokenize(input) {
  const tokens = [];
  const src = input;
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[0-9.]/.test(src[j])) j += 1;
      const raw = src.slice(i, j);
      if ((raw.match(/\./g) || []).length > 1) throw new Error("bad number");
      tokens.push({ type: "num", value: Number(raw) });
      i = j;
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[a-zA-Z]/.test(src[j])) j += 1;
      tokens.push({ type: "id", value: src.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if ("+-*/%^()".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i += 1;
      continue;
    }
    throw new Error("bad token");
  }
  return tokens;
}

function parse(tokens) {
  let i = 0;

  function peek() {
    return tokens[i];
  }
  function eat(value) {
    const tok = tokens[i];
    if (!tok || (value && tok.value !== value)) throw new Error("unexpected");
    i += 1;
    return tok;
  }

  function parseExpr() {
    let left = parseTerm();
    while (peek() && (peek().value === "+" || peek().value === "-")) {
      const op = eat().value;
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parseUnary();
    while (peek() && (peek().value === "*" || peek().value === "/" || peek().value === "%")) {
      const op = eat().value;
      const right = parseUnary();
      if (op === "*") left *= right;
      else if (op === "/") left /= right;
      else left %= right;
    }
    return left;
  }

  function parsePower() {
    const left = parsePrimary();
    if (peek() && peek().value === "^") {
      eat();
      return left ** parseUnary();
    }
    return left;
  }

  function parseUnary() {
    if (peek() && peek().value === "+") {
      eat();
      return parseUnary();
    }
    if (peek() && peek().value === "-") {
      eat();
      return -parseUnary();
    }
    return parsePower();
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) throw new Error("eof");
    if (tok.type === "num") {
      eat();
      return tok.value;
    }
    if (tok.type === "id") {
      eat();
      if (CONSTANTS[tok.value] != null) return CONSTANTS[tok.value];
      const fn = FUNCTIONS[tok.value];
      if (!fn) throw new Error("unknown id");
      eat("(");
      const arg = parseExpr();
      eat(")");
      return fn(arg);
    }
    if (tok.value === "(") {
      eat("(");
      const value = parseExpr();
      eat(")");
      return value;
    }
    throw new Error("primary");
  }

  const value = parseExpr();
  if (i !== tokens.length) throw new Error("trailing");
  return value;
}

function formatNumber(value) {
  if (!Number.isFinite(value)) return null;
  const abs = Math.abs(value);
  if (abs !== 0 && (abs >= 1e21 || abs < 1e-9)) return value.toExponential(8);
  return String(Number(value.toPrecision(12)));
}

function tryCalculate(query) {
  if (!looksLikeMath(query)) return null;
  try {
    const value = parse(tokenize(preprocess(query)));
    const formatted = formatNumber(value);
    if (formatted == null) return null;
    return {
      id: `calc:${query}`,
      kind: "calc",
      title: groupDigits(formatted),
      subtitle: query.trim(),
      copyText: formatted,
      score: 1000,
    };
  } catch {
    return null;
  }
}

module.exports = { tryCalculate, looksLikeMath };
