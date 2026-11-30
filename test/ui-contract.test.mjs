import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(path.join(root, "site/index.html"), "utf8");
const css = readFileSync(path.join(root, "site/styles.css"), "utf8");
const app = readFileSync(path.join(root, "site/app.js"), "utf8");

test("index is usable on a phone-width viewport and does not overclaim a payment", () => {
  assert.match(html, /name="viewport"/);
  assert.match(html, /width=device-width/);
  assert.match(html, /href="\/demo\.mp4"/);
  assert.match(html, /not a completed on-chain payment/i);
  assert.doesNotMatch(html, /is a completed on-chain payment/i);
  assert.match(html, /class="footnote"/);
  assert.match(html, /id="blocked-note"/);
  assert.match(html, /HSP payment is not live/);
  assert.match(html, /HTTP 403/);
  assert.match(html, /allowlist confirmation is still missing/);
  assert.doesNotMatch(html, /HSP payment is live/);
});

test("styles hide [hidden] elements and tighten the layout at phone width", () => {
  assert.match(css, /\[hidden\]/);
  assert.match(css, /display:\s*none\s*!important/);
  assert.match(css, /@media \(max-width:\s*720px\)/);
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /grid-template-columns:\s*1fr/);
  assert.match(css, /font:\s*16px/);
});

test("the blocked result is shown immediately and the next action is scrolled into view", () => {
  assert.match(app, /function renderHonestyFromView/);
  assert.match(app, /function revealNext/);
  assert.match(app, /gateway_blocked/);
  assert.match(app, /HSP payment is not live/);
  assert.match(app, /HTTP 403/);
  assert.match(app, /allowlist confirmation is still missing/);
  assert.doesNotMatch(app, /HSP payment is live/);
});

test("the recorded local demo file is present", () => {
  assert.equal(existsSync(path.join(root, "docs/termslip-demo.mp4")), true);
});
