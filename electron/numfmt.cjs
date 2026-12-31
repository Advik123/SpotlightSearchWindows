"use strict";

function groupDigits(text) {
  const str = String(text);
  const dot = str.indexOf(".");
  const intPart = dot === -1 ? str : str.slice(0, dot);
  const rest = dot === -1 ? "" : str.slice(dot);
  if (!/^-?\d+$/.test(intPart)) return str;
  const sign = intPart.startsWith("-") ? "-" : "";
  const digits = intPart.slice(sign.length);
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + rest;
}

module.exports = { groupDigits };
