import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const ASK_PATH = path.join(REPO_ROOT, "patches/antigravity/askUserQuestion.js");
const TOOL_COMPAT_PATH = path.join(REPO_ROOT, "patches/antigravity/toolCompat.js");
const PERSONA_MOD_PATH = path.join(REPO_ROOT, "patches/antigravity/personaMod.js");
const PROXY_PATH = path.join(REPO_ROOT, "patches/antigravity/accountProxy.js");
const KALI_EPSILON_PATH = path.join(REPO_ROOT, "patches/antigravity/personas/kali-epsilon.json");
const LIVE_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const INDEX_PATH = path.join(REPO_ROOT, "patches/antigravity/index.mjs");

test("askUserQuestion: injectAskUserQuestionIntoGeminiRequest registers tool + prompt for all roles and respects round cap & utility skip", () => {
  const auq = require(ASK_PATH);
  const reqObj = {
    model: "gemini-4-neon-medium",
    request: {
      systemInstruction: { parts: [{ text: "Base system prompt" }] },
      contents: [{ role: "user", parts: [{ text: "build me a dashboard" }] }],
      tools: [{ functionDeclarations: [{ name: "read_file" }] }],
    },
  };

  const res = auq.injectAskUserQuestionIntoGeminiRequest(reqObj, { enabled: true, isUtility: false, round: 0 });
  assert.equal(res.changed, true);
  const sysText = reqObj.request.systemInstruction.parts.map((p) => p.text).join("\n");
  assert.match(sysText, /ask_user_question/);
  assert.match(sysText, /AskUserQuestion/);
  assert.match(sysText, /ONLY call `ask_user_question` when/);
  const decls = reqObj.request.tools[0].functionDeclarations;
  const toolDecl = decls.find((d) => d.name === "ask_user_question");
  assert.ok(toolDecl, "ask_user_question must be registered in functionDeclarations");
  assert.ok(toolDecl.parameters?.properties?.questions, "tool schema must include questions array");

  // Idempotent on second call.
  const res2 = auq.injectAskUserQuestionIntoGeminiRequest(reqObj, { enabled: true, isUtility: false, round: 0 });
  assert.equal(res2.changed, false);
  assert.equal(decls.filter((d) => d.name === "ask_user_question").length, 1);

  // Round cap (round >= 2) skips injection.
  const reqCapped = { request: { contents: [], tools: [] } };
  const resCap = auq.injectAskUserQuestionIntoGeminiRequest(reqCapped, { enabled: true, isUtility: false, round: 2 });
  assert.equal(resCap.changed, false);

  // Utility calls skip injection.
  const reqUtil = { request: { contents: [], tools: [] } };
  const resUtil = auq.injectAskUserQuestionIntoGeminiRequest(reqUtil, { enabled: true, isUtility: true, round: 0 });
  assert.equal(resUtil.changed, false);
});

test("askUserQuestion: validateQuestions caps questions/options, strips synthetic Custom option, and ensures Recommended", () => {
  const auq = require(ASK_PATH);
  const validated = auq.validateQuestions({
    questions: [
      {
        id: "q1",
        header: "Framework",
        question: "Which frontend framework?",
        options: [
          { label: "React + Vite", description: "Fast SPA" },
          { label: "SvelteKit", description: "Compact" },
          { label: "Other", description: "Should be stripped" },
          { label: "Custom", description: "Should be stripped" },
        ],
      },
    ],
  });
  assert.equal(validated.length, 1);
  assert.equal(validated[0].options.length, 2, "synthetic Other/Custom options must be stripped");
  assert.equal(validated[0].options[0].recommended, true, "first option defaults to recommended when omitted");
});

test("askUserQuestion: extractAskUserCalls parses structured fallback for toolless providers (Gemini Web / ChatGPT)", () => {
  const auq = require(ASK_PATH);
  const text = `<ask_user_question>{"questions":[{"id":"q1","header":"DB","question":"Which database?","options":[{"label":"SQLite","recommended":true},{"label":"Postgres"}]}]}</ask_user_question>`;
  const calls = auq.extractAskUserCalls(text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "ask_user_question");
  assert.equal(calls[0].args.questions[0].options[0].label, "SQLite");
});

test("askUserQuestion: proxy pause/resume state + /_agy/ask-user/* endpoints fold preset & custom answers into resumed request", async () => {
  const auq = require(ASK_PATH);
  const { AccountProxyManager } = require(PROXY_PATH);
  const mgr = new AccountProxyManager({ port: 0 });

  const origReq = {
    model: "gemini-4-neon-medium",
    request: {
      contents: [{ role: "user", parts: [{ text: "build me a dashboard" }] }],
    },
  };
  const fc = {
    id: "call_auq_1",
    name: "ask_user_question",
    args: {
      questions: [
        {
          id: "q1",
          header: "Framework",
          question: "Which framework?",
          options: [
            { label: "React + Vite", recommended: true },
            { label: "Vue 3", recommended: false },
          ],
        },
        {
          id: "q2",
          header: "Auth",
          question: "Auth mechanism?",
          options: [
            { label: "OAuth", recommended: true },
            { label: "API Key", recommended: false },
          ],
        },
      ],
    },
  };

  // Start paused turn.
  const pausePromise = mgr.handleAskUserQuestionPause(origReq, fc, {
    conversationId: "conv-pause-1",
    modelHint: "kali-neon@minimax:MiniMax-M3.1-Flash",
  });

  // Query GET /_agy/ask-user/pending.
  const makeMockRes = () => {
    const chunks = [];
    return {
      statusCode: 0,
      writeHead(code) { this.statusCode = code; },
      end(c) { if (c) chunks.push(Buffer.from(c)); },
      json() { return JSON.parse(Buffer.concat(chunks).toString("utf8")); },
    };
  };
  const pendingRes = makeMockRes();
  await mgr.handleAskUserApiRequest("/_agy/ask-user/pending", { method: "GET", url: "/_agy/ask-user/pending?conversationId=conv-pause-1" }, pendingRes, Buffer.alloc(0));
  assert.equal(pendingRes.statusCode, 200);
  const pendingData = pendingRes.json();
  assert.equal(pendingData.pending.length, 1);
  const qId = pendingData.pending[0].id;

  // Submit preset + custom answer via POST /_agy/ask-user/answer.
  const answerRes = makeMockRes();
  const ansBody = Buffer.from(JSON.stringify({
    id: qId,
    answers: {
      q1: { kind: "preset", value: "React + Vite" },
      q2: { kind: "custom", value: "Magic link email" },
    },
    skipped: false,
  }));
  await mgr.handleAskUserApiRequest("/_agy/ask-user/answer", { method: "POST", url: "/_agy/ask-user/answer" }, answerRes, ansBody);
  assert.equal(answerRes.statusCode, 200);
  assert.equal(answerRes.json().ok, true);

  // Pause promise resolves with resumed Gemini request containing model functionCall + user functionResponse.
  const resumed = await pausePromise;
  assert.ok(resumed);
  assert.equal(resumed.round, 1);
  const contents = resumed.resumedReqObj.request.contents;
  assert.equal(contents.length, 3, "original user turn + model functionCall + user functionResponse");
  assert.equal(contents[1].parts[0].functionCall.name, "ask_user_question");
  assert.equal(contents[2].parts[0].functionResponse.name, "ask_user_question");
  assert.match(contents[2].parts[0].functionResponse.response.summary, /- Framework: React \+ Vite/);
  assert.match(contents[2].parts[0].functionResponse.response.summary, /- Auth: Magic link email/);
});

test("askUserQuestion: system prompt awareness in Kali coordinator, Kali worker, kali-epsilon.json, toolCompat, live.js, and index.mjs", () => {
  const personaSrc = fs.readFileSync(PERSONA_MOD_PATH, "utf8");
  assert.match(personaSrc, /"ask_user_question"/, "KALI_NEON_ALLOWED_TOOLS must allow ask_user_question");
  assert.match(personaSrc, /Clarifying questions \(ask_user_question\)/, "Kali coordinator/worker addenda must document ask_user_question");

  const kaliJson = JSON.parse(fs.readFileSync(KALI_EPSILON_PATH, "utf8"));
  assert.match(kaliJson.system, /ask_user_question/, "kali-epsilon.json must document ask_user_question");

  const tcSrc = fs.readFileSync(TOOL_COMPAT_PATH, "utf8");
  assert.match(tcSrc, /ask_user_question:\s*"notify_user"/);
  assert.match(tcSrc, /AskUserQuestion:\s*"notify_user"/);

  const liveSrc = fs.readFileSync(LIVE_PATH, "utf8");
  assert.match(liveSrc, /clarifyingQuestions:\s*true/);
  assert.match(liveSrc, /id:\s*"clarifyingQuestions"/);

  const indexSrc = fs.readFileSync(INDEX_PATH, "utf8");
  assert.match(indexSrc, /"askUserQuestion\.js"/);
});

test("askUserQuestion renderer picker: renders data-agy-own=1, preset + Recommended + Custom answer, keyboard Escape, and submits once", () => {
  const src = fs.readFileSync(ASK_PATH, "utf8");
  const docListeners = new Map();
  function makeEl(tag) {
    return {
      tagName: tag.toUpperCase(),
      _attrs: new Map(),
      children: [],
      parentNode: null,
      style: {},
      dataset: {},
      className: "",
      textContent: "",
      value: "",
      type: "",
      placeholder: "",
      getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; },
      setAttribute(k, v) { this._attrs.set(k, String(v)); },
      removeAttribute(k) { this._attrs.delete(k); },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      remove() {
        if (this.parentNode) {
          const i = this.parentNode.children.indexOf(this);
          if (i >= 0) this.parentNode.children.splice(i, 1);
        }
      },
      addEventListener(ev, fn) {
        if (!this._ev) this._ev = new Map();
        if (!this._ev.has(ev)) this._ev.set(ev, []);
        this._ev.get(ev).push(fn);
      },
      dispatch(ev, payload = {}) {
        for (const fn of this._ev?.get(ev) || []) fn({ preventDefault() {}, stopPropagation() {}, ...payload });
      },
      focus() {},
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (sel === "[data-agy-clarify-option]" && ch.getAttribute("data-agy-clarify-option") === "1") out.push(ch);
            if (sel === "[data-agy-clarify-custom-input]" && ch.getAttribute("data-agy-clarify-custom-input") === "1") out.push(ch);
            if (sel === "[data-agy-clarify-submit]" && ch.getAttribute("data-agy-clarify-submit") === "1") out.push(ch);
            if (sel === "[data-agy-clarify-rec-badge]" && ch.getAttribute("data-agy-clarify-rec-badge") === "1") out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    };
  }
  const body = makeEl("body");
  const doc = {
    body,
    activeElement: null,
    createElement: (t) => makeEl(t),
    querySelector: () => null,
    addEventListener(ev, fn) { docListeners.set(ev, fn); },
    removeEventListener(ev) { docListeners.delete(ev); },
  };
  const win = { document: doc };
  win.window = win;
  vm.runInNewContext(src, { window: win, document: doc, console, Map, Set, Array, Object, String, Number, Boolean, Promise, JSON, Date, setTimeout, clearTimeout, setInterval, clearInterval });

  const ui = win.__agyAskUserQuestion;
  assert.ok(ui);
  let submitted = null;
  const pop = ui.openAskUserQuestionPicker({
    id: "auq_test_1",
    questions: [
      {
        id: "q1",
        header: "Framework",
        question: "Which framework?",
        options: [
          { label: "React + Vite", description: "Fast SPA", recommended: true },
          { label: "SvelteKit", description: "Compact", recommended: false },
        ],
      },
    ],
    onSubmit: (res) => { submitted = res; },
  });
  assert.equal(pop.getAttribute("data-agy-own"), "1", "picker must set data-agy-own=1 for MutationObserver ignore");
  assert.equal(pop.querySelectorAll("[data-agy-clarify-option]").length, 2);
  assert.equal(pop.querySelectorAll("[data-agy-clarify-rec-badge]").length, 1);

  const customInput = pop.querySelector("[data-agy-clarify-custom-input]");
  customInput.value = "SolidJS + Tailwind";
  customInput.dispatch("input");
  pop.querySelector("[data-agy-clarify-submit]").dispatch("click");
  assert.ok(submitted);
  assert.equal(submitted.skipped, false);
  assert.match(submitted.formatted.summary, /- Framework: SolidJS \+ Tailwind/);

  // Test Escape dismissal calls onSkip.
  let skipped = false;
  ui.openAskUserQuestionPicker({
    id: "auq_test_2",
    questions: [
      { id: "q1", header: "DB", question: "DB?", options: [{ label: "SQLite", recommended: true }, { label: "Postgres" }] },
    ],
    onSkip: () => { skipped = true; },
  });
  docListeners.get("keydown")?.({ key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.equal(skipped, true, "Escape key must dismiss picker and call onSkip");
});
