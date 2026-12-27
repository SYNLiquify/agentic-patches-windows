import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");
const LIVE_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");

test("Swarm UI sticky headers and goal/brief blocks prevent text overlap and preserve z-index hierarchy", () => {
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  const js = fs.readFileSync(LIVE_JS_PATH, "utf8");

  // 1. Sticky headers under live backgrounds must restore an opaque surface background + isolation
  assert.match(
    css,
    /html\.agy-bg-active\s+\.sticky:not\(\[data-agy-own="1"\]\)[\s\S]*?background-color:\s*var\(--agy-theme-surface[\s\S]*?isolation:\s*isolate;[\s\S]*?z-index:\s*20;/,
    "sticky headers under html.agy-bg-active must restore opaque background-color, isolation: isolate, and z-index: 20"
  );

  // 2. Light theme override must also exist for sticky headers
  assert.match(
    css,
    /html\.agy-bg-active\.agy-theme-light\s+\.sticky:not\(\[data-agy-own="1"\]\)/,
    "light theme sticky header backdrop rule must exist"
  );

  // 3. Swarm header/goal/brief blocks must use relative flow layout, auto height, and text wrapping
  assert.match(
    css,
    /\[data-testid\*="swarm-goal"\][\s\S]*?position:\s*relative;[\s\S]*?height:\s*auto\s*!important;[\s\S]*?overflow-wrap:\s*anywhere;/,
    "swarm header/goal/brief blocks must use relative flow layout with auto height and wrapping"
  );

  // 4. Swarm goal/brief blocks must clamp long text with bounded max-height + scroll
  assert.match(
    css,
    /\[data-testid\*="swarm-goal"\],\s*\[data-testid\*="swarm-brief"\]\s*\{[\s\S]*?-webkit-line-clamp:\s*4;[\s\S]*?max-height:\s*7\.5em;[\s\S]*?overflow-y:\s*auto;/,
    "swarm goal/brief blocks must be clamped with bounded max-height and scroll"
  );

  // 5. Z-index discipline: swarm sticky (20) < ask-user picker (2147482050) < effort flyout (2147482100/2147482200)
  const pickerZ = Number(css.match(/\.agy-ask-user-picker\s*\{[^}]*?z-index:\s*(\d+);/)?.[1] || 0);
  const flyoutZ = Number(css.match(/\.agy-effort-flyout\s*\{[^}]*?z-index:\s*(\d+)/)?.[1] || 0);
  assert.equal(pickerZ, 2147482050, "AskUserQuestion picker z-index must remain 2147482050");
  assert.ok(20 < pickerZ && pickerZ < flyoutZ, `z-index hierarchy broken: swarm=20, picker=${pickerZ}, flyout=${flyoutZ}`);

  // 6. ensureAgyDomBus IGNORE_SELECTOR must keep [data-agy-own='1'] intact
  assert.match(js, /IGNORE_SELECTOR[\s\S]*?\[data-agy-own='1'\]/, "ensureAgyDomBus IGNORE_SELECTOR must skip [data-agy-own='1']");
});
