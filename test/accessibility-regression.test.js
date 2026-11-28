import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const css = await readFile(new URL("../public/css/styles.css", import.meta.url), "utf8");
const app = await readFile(new URL("../public/js/app.js", import.meta.url), "utf8");

test("main document retains semantic landmarks and skip navigation", () => {
  assert.match(html, /<main\b/i);
  assert.match(html, /<nav\b/i);
  assert.match(html, /class="skip-link"/i);
  assert.match(html, /<footer\b/i);
});

test("forms expose labels and status regions for assistive technology", () => {
  assert.match(html, /<label\b/i);
  assert.match(html, /aria-live=/i);
  assert.match(html, /role="status"/i);
  assert.match(html, /aria-expanded=/i);
});

test("keyboard focus and reduced-motion preferences remain styled", () => {
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

test("dynamic UI rendering uses text nodes rather than HTML injection", () => {
  assert.match(app, /textContent/);
  assert.doesNotMatch(app, /\.innerHTML\s*=/);
});
