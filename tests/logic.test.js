"use strict";
const assert = require("node:assert");
// app.js usa localStorage/document só no navegador; aqui testamos a lógica pura exportada.
global.localStorage = { getItem: () => null, setItem: () => {} };
const { shiftMonth, monthOf } = require("../assets/app.js");

assert.strictEqual(monthOf("2026-12-20"), "2026-12");
assert.strictEqual(shiftMonth("2026-12", 1), "2027-01");
assert.strictEqual(shiftMonth("2026-01", -1), "2025-12");
assert.strictEqual(shiftMonth("2026-12", -5), "2026-07");
console.log("logic.test.js: ok");
