"use strict";

const { groupDigits } = require("./numfmt.cjs");

const UNITS = {
  mm: { dim: "length", toBase: 0.001, names: ["mm", "millimeter", "millimeters", "millimetre", "millimetres"] },
  cm: { dim: "length", toBase: 0.01, names: ["cm", "centimeter", "centimeters", "centimetre", "centimetres"] },
  m: { dim: "length", toBase: 1, names: ["m", "meter", "meters", "metre", "metres"] },
  km: { dim: "length", toBase: 1000, names: ["km", "kilometer", "kilometers", "kilometre", "kilometres"] },
  in: { dim: "length", toBase: 0.0254, names: ["in", "inch", "inches"] },
  ft: { dim: "length", toBase: 0.3048, names: ["ft", "foot", "feet"] },
  yd: { dim: "length", toBase: 0.9144, names: ["yd", "yard", "yards"] },
  mi: { dim: "length", toBase: 1609.344, names: ["mi", "mile", "miles"] },

  mg: { dim: "mass", toBase: 0.000001, names: ["mg", "milligram", "milligrams"] },
  g: { dim: "mass", toBase: 0.001, names: ["g", "gram", "grams"] },
  kg: { dim: "mass", toBase: 1, names: ["kg", "kilogram", "kilograms"] },
  oz: { dim: "mass", toBase: 0.028349523125, names: ["oz", "ounce", "ounces"] },
  lb: { dim: "mass", toBase: 0.45359237, names: ["lb", "lbs", "pound", "pounds"] },

  ml: { dim: "volume", toBase: 0.001, names: ["ml", "milliliter", "milliliters", "millilitre", "millilitres"] },
  l: { dim: "volume", toBase: 1, names: ["l", "liter", "liters", "litre", "litres"] },
  tsp: { dim: "volume", toBase: 0.00492892159375, names: ["tsp", "teaspoon", "teaspoons"] },
  tbsp: { dim: "volume", toBase: 0.01478676478125, names: ["tbsp", "tablespoon", "tablespoons"] },
  cup: { dim: "volume", toBase: 0.2365882365, names: ["cup", "cups"] },
  pt: { dim: "volume", toBase: 0.473176473, names: ["pt", "pint", "pints"] },
  gal: { dim: "volume", toBase: 3.785411784, names: ["gal", "gallon", "gallons"] },

  c: { dim: "temp", names: ["c", "°c", "celsius"] },
  f: { dim: "temp", names: ["f", "°f", "fahrenheit"] },
  k: { dim: "temp", names: ["k", "kelvin"] },

  ms: { dim: "time", toBase: 0.001, names: ["ms", "millisecond", "milliseconds"] },
  s: { dim: "time", toBase: 1, names: ["s", "sec", "secs", "second", "seconds"] },
  min: { dim: "time", toBase: 60, names: ["min", "mins", "minute", "minutes"] },
  h: { dim: "time", toBase: 3600, names: ["h", "hr", "hrs", "hour", "hours"] },
  day: { dim: "time", toBase: 86400, names: ["d", "day", "days"] },
  week: { dim: "time", toBase: 604800, names: ["week", "weeks"] },
  year: { dim: "time", toBase: 31557600, names: ["year", "years", "yr", "yrs"] },

  b: { dim: "data", toBase: 1, names: ["b", "byte", "bytes"] },
  kb: { dim: "data", toBase: 1024, names: ["kb", "kilobyte", "kilobytes"] },
  mb: { dim: "data", toBase: 1024 ** 2, names: ["mb", "megabyte", "megabytes"] },
  gb: { dim: "data", toBase: 1024 ** 3, names: ["gb", "gigabyte", "gigabytes"] },
  tb: { dim: "data", toBase: 1024 ** 4, names: ["tb", "terabyte", "terabytes"] },

  mps: { dim: "speed", toBase: 1, names: ["m/s", "mps"] },
  kph: { dim: "speed", toBase: 1000 / 3600, names: ["kph", "km/h", "kmh"] },
  mph: { dim: "speed", toBase: 1609.344 / 3600, names: ["mph"] },

  m2: { dim: "area", toBase: 1, names: ["m2", "m²", "sqm"] },
  ft2: { dim: "area", toBase: 0.09290304, names: ["ft2", "ft²", "sqft", "sq ft"] },
  acre: { dim: "area", toBase: 4046.8564224, names: ["acre", "acres"] },
};

const ALIAS = new Map();
for (const [id, unit] of Object.entries(UNITS)) {
  for (const name of unit.names) ALIAS.set(name.toLowerCase(), id);
}

function normalizeUnit(raw) {
  return ALIAS.get(String(raw).trim().toLowerCase()) || null;
}

function toCelsius(value, unit) {
  if (unit === "c") return value;
  if (unit === "f") return ((value - 32) * 5) / 9;
  return value - 273.15;
}

function fromCelsius(value, unit) {
  if (unit === "c") return value;
  if (unit === "f") return (value * 9) / 5 + 32;
  return value + 273.15;
}

function format(value) {
  if (!Number.isFinite(value)) return null;
  const abs = Math.abs(value);
  if (abs !== 0 && (abs >= 1e21 || abs < 1e-6)) return value.toExponential(6);
  return String(Number(value.toPrecision(8)));
}

function parseConversion(query) {
  const q = query.trim().replace(/\bsq\s+ft\b/gi, "sqft");
  const match = q.match(
    /^(-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?)\s*([a-zA-Z°µ/³²0-9]+)\s+(?:to|in|as)\s+([a-zA-Z°µ/³²0-9]+)$/i
  );
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, ""));
  const from = normalizeUnit(match[2]);
  const to = normalizeUnit(match[3]);
  if (!from || !to) return null;
  if (UNITS[from].dim !== UNITS[to].dim) return null;
  return { amount, from, to };
}

function convert(amount, from, to) {
  if (UNITS[from].dim === "temp") {
    return fromCelsius(toCelsius(amount, from), to);
  }
  return (amount * UNITS[from].toBase) / UNITS[to].toBase;
}

function tryConvert(query) {
  const parsed = parseConversion(query);
  if (!parsed) return null;
  const value = convert(parsed.amount, parsed.from, parsed.to);
  const formatted = format(value);
  if (formatted == null) return null;
  const unitLabel = UNITS[parsed.to].names[0];
  return {
    id: `convert:${query}`,
    kind: "conversion",
    title: `${groupDigits(formatted)} ${unitLabel}`,
    subtitle: `${parsed.amount} ${UNITS[parsed.from].names[0]} → ${unitLabel}`,
    copyText: `${formatted} ${unitLabel}`,
    score: 1000,
  };
}

module.exports = { tryConvert, parseConversion, convert };
