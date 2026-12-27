import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");
const AUQ_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/askUserQuestion.js");
const INDEX_HTML_PATH = path.join(__dirname, "index.html");

const auq = require(AUQ_JS_PATH);

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function makeSseTextFrame(text) {
  return `data: ${JSON.stringify({
    candidates: [{ content: { role: "model", parts: [{ text }] } }],
  })}\n\n`;
}

function makeSseFunctionCallFrame(name, args, id = "fc-1") {
  return `data: ${JSON.stringify({
    candidates: [
      {
        content: {
          role: "model",
          parts: [{ functionCall: { id, name, args } }],
        },
      },
    ],
  })}\n\n`;
}

export function createDashboardServer({ port = Number(process.env.PORT || 4747), host = "127.0.0.1" } = {}) {
  const mainState = auq.createQuestionState({ maxRounds: 2, timeoutMs: 120000 });
  const extraStates = new Set();
  const reports = new Map();
  let unhandledRejections = 0;

  const onUnhandledRejection = () => {
    unhandledRejections += 1;
  };
  process.on("unhandledRejection", onUnhandledRejection);

  const allStates = () => [mainState, ...extraStates];

  const getPendingAcrossStates = (conversationId) => {
    const out = [];
    for (const st of allStates()) {
      const list = st.getPending(conversationId ? { conversationId } : {});
      if (Array.isArray(list)) out.push(...list);
    }
    return out;
  };

  const ackAcrossStates = (id) => {
    for (const st of allStates()) {
      if (st.ack(id)) return true;
    }
    return false;
  };

  const answerAcrossStates = ({ id, answers, skipped }) => {
    for (const st of allStates()) {
      const res = st.submitAnswer({ id, answers, skipped });
      if (res?.ok) return res;
    }
    return { ok: false, error: "not_found" };
  };

  const handleStream = async (req, res) => {
    let body = {};
    try {
      body = await readJsonBody(req);
    } catch {
      return sendJson(res, 400, { error: "invalid_json" });
    }

    const scenario = String(body.scenario || "ambiguous").trim();
    const prompt = String(body.prompt || "build me a dashboard").trim() || "build me a dashboard";
    const runId = String(body.runId || `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const conversationId = String(body.conversationId || `dash-${scenario}-${runId}`);
    const timeoutMs = Math.max(50, Math.min(30000, Number(body.timeoutMs) || 10000));

    const unhandledBefore = unhandledRejections;
    let state = mainState;
    let cleanupExtraState = null;

    if (scenario === "timeout") {
      state = auq.createQuestionState({ maxRounds: 2, timeoutMs });
      extraStates.add(state);
      cleanupExtraState = () => extraStates.delete(state);
    }

    const report = {
      runId,
      scenario,
      conversationId,
      prompt,
      startedAt: Date.now(),
      finishedAt: 0,
      writeHeadCount: 0,
      endCount: 0,
      wireText: "",
      functionCallLeaked: false,
      doneLeakedBeforeResume: false,
      resumed: false,
      resumedRequest: null,
      resumedHasOriginalTurn: false,
      resumedHasFunctionResponse: false,
      resumedError: "",
      timedOut: false,
      aborted: false,
      pickerExpected: scenario === "ambiguous" || scenario === "timeout" || scenario === "client_abort",
      pickerTriggered: false,
      pendingAfterEnd: 0,
      unhandledRejectionsDelta: 0,
      invariants: {},
      allPassed: false,
    };
    reports.set(runId, report);

    const finalizeReport = () => {
      if (cleanupExtraState) {
        cleanupExtraState();
        cleanupExtraState = null;
      }
      report.finishedAt = Date.now();
      report.pendingAfterEnd = state.getPending({ conversationId }).length;
      report.unhandledRejectionsDelta = unhandledRejections - unhandledBefore;

      const fnCallSuppressed = !report.functionCallLeaked;
      const doneSuppressed = !report.doneLeakedBeforeResume;
      const singleWriteHead = report.writeHeadCount === 1;
      const singleEnd = scenario === "client_abort" ? report.endCount <= 1 : report.endCount === 1;
      const noUnhandled = report.unhandledRejectionsDelta === 0;
      const noDanglingPending = report.pendingAfterEnd === 0;

      const inv = {
        functionCallSuppressed: fnCallSuppressed,
        doneSuppressedBeforeResume: doneSuppressed,
        singleWriteHead,
        singleEnd,
        noUnhandledRejection: noUnhandled,
        noDanglingPending,
      };

      if (scenario === "ambiguous") {
        inv.pickerTriggered = report.pickerTriggered === true;
        inv.resumedWithOriginalTurnAndFunctionResponse =
          report.resumed && report.resumedHasOriginalTurn && report.resumedHasFunctionResponse;
      } else if (scenario === "clear") {
        inv.noPickerTriggered = report.pickerTriggered === false;
        inv.notResumed = report.resumed === false;
      } else if (scenario === "invalid_args") {
        inv.noPickerTriggered = report.pickerTriggered === false;
        inv.resumedWithErrorFunctionResponse =
          report.resumed &&
          report.resumedHasOriginalTurn &&
          report.resumedHasFunctionResponse &&
          /Invalid ask_user_question arguments/i.test(report.resumedError);
      } else if (scenario === "round_cap") {
        inv.noThirdPickerTriggered = report.pickerTriggered === false;
        inv.resumedWithRoundCapError =
          report.resumed &&
          report.resumedHasOriginalTurn &&
          report.resumedHasFunctionResponse &&
          /round cap/i.test(report.resumedError);
      } else if (scenario === "timeout") {
        inv.pickerTriggered = report.pickerTriggered === true;
        inv.resumedWithTimedOut =
          report.resumed &&
          report.resumedHasOriginalTurn &&
          report.resumedHasFunctionResponse &&
          report.timedOut === true;
      } else if (scenario === "client_abort") {
        inv.abortedCleanly = report.aborted === true && noDanglingPending && noUnhandled;
      }

      report.invariants = inv;
      report.allPassed = Object.values(inv).every(Boolean);
    };

    const origReqObj = {
      model: "gemini-4-neon-medium",
      request: {
        systemInstruction: { parts: [{ text: "Dashboard simulated agent." }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
      },
    };
    auq.injectAskUserQuestionIntoGeminiRequest(origReqObj, { enabled: true, isUtility: false, round: 0 });

    const trackedRes = new Proxy(res, {
      get(target, prop) {
        if (prop === "writeHead") {
          return (code, statusMessage, hdrsArg) => {
            report.writeHeadCount += 1;
            if (hdrsArg !== undefined) return target.writeHead(code, statusMessage, hdrsArg);
            if (statusMessage !== undefined) return target.writeHead(code, statusMessage);
            return target.writeHead(code);
          };
        }
        if (prop === "write") {
          return (chunk, enc, cb) => {
            if (chunk != null) {
              const s = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
              report.wireText += s;
              if (/"functionCall"[\s\S]*?"ask_user_question"/i.test(s) || /<ask_user_question>/i.test(s)) {
                report.functionCallLeaked = true;
              }
              if (!report.resumed && scenario !== "clear" && /data:\s*\[DONE\]/i.test(s)) {
                report.doneLeakedBeforeResume = true;
              }
            }
            return target.write(chunk, enc, cb);
          };
        }
        if (prop === "end") {
          return (chunk, enc, cb) => {
            report.endCount += 1;
            if (chunk != null && typeof chunk !== "function") {
              const s = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
              report.wireText += s;
            }
            finalizeReport();
            return target.end(chunk, enc, cb);
          };
        }
        const val = target[prop];
        return typeof val === "function" ? val.bind(target) : val;
      },
    });

    res.on("close", () => {
      if (!res.writableFinished) {
        report.aborted = true;
        setTimeout(() => finalizeReport(), 25);
      }
    });

    const origCreatePending = state.createPending.bind(state);
    const instrumentedState = new Proxy(state, {
      get(target, prop) {
        if (prop === "createPending") {
          return (opts) => {
            const p = origCreatePending(opts);
            if (p) report.pickerTriggered = true;
            return p;
          };
        }
        const val = target[prop];
        return typeof val === "function" ? val.bind(target) : val;
      },
    });

    const wrapped = auq.wrapResWithAskUserQuestionPause(trackedRes, {
      req,
      origReqObj,
      conversationId,
      modelHint: "gemini-4-neon-medium",
      state: instrumentedState,
      onResume: async (resumedReqObj, resumeRes) => {
        report.resumed = true;
        report.resumedRequest = resumedReqObj;
        const contents = Array.isArray(resumedReqObj?.request?.contents) ? resumedReqObj.request.contents : [];
        const firstUserText = contents[0]?.parts?.[0]?.text || "";
        report.resumedHasOriginalTurn = firstUserText === prompt;
        const fnRespPart = contents
          .flatMap((c) => (Array.isArray(c?.parts) ? c.parts : []))
          .find((p) => p && p.functionResponse && p.functionResponse.name === "ask_user_question");
        report.resumedHasFunctionResponse = Boolean(fnRespPart);
        const respPayload = fnRespPart?.functionResponse?.response || {};
        report.resumedError = String(respPayload.error || "");
        report.timedOut = Boolean(respPayload.timedOut);

        let replyText = "";
        if (respPayload.error) {
          replyText = `[Resumed after tool error] ${respPayload.error} Proceeding directly with best-effort output for: "${prompt}".`;
        } else if (respPayload.timedOut) {
          replyText = `[Resumed after timeout] User did not answer in time. Proceeding with recommended defaults for: "${prompt}".`;
        } else if (respPayload.skipped) {
          replyText = `[Resumed after skip] User skipped clarifying questions. Proceeding with recommended defaults for: "${prompt}".`;
        } else {
          const summary =
            respPayload.formatted ||
            JSON.stringify(respPayload.answers || respPayload);
          replyText = `[Resumed on original turn] Received clarification: ${summary}\nBuilding your solution for "${prompt}" now!`;
        }

        resumeRes.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
        resumeRes.write(makeSseTextFrame(replyText));
        resumeRes.write("data: [DONE]\n\n");
        resumeRes.end();
      },
    });

    // Pre-seed 2 completed rounds for round_cap scenario using the real state object.
    if (scenario === "round_cap") {
      for (let r = 0; r < 2; r += 1) {
        const p = state.createPending({
          conversationId,
          questions: [
            {
              id: `seed-${r}`,
              header: "Seed",
              question: `Seed round ${r + 1}?`,
              options: [
                { label: "Yes", recommended: true },
                { label: "No", recommended: false },
              ],
            },
          ],
        });
        if (p) {
          state.submitAnswer({ id: p.id, answers: { [`seed-${r}`]: "Yes" }, skipped: false });
          await p.promise;
        }
      }
    }

    wrapped.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Agy-Dashboard-Run": runId,
    });

    if (scenario === "clear") {
      wrapped.write(makeSseTextFrame(`Direct answer (no clarifying questions needed) for: "${prompt}".\n2 + 2 = 4.`));
      wrapped.write("data: [DONE]\n\n");
      wrapped.end();
      return;
    }

    if (scenario === "invalid_args") {
      wrapped.write(
        makeSseFunctionCallFrame("ask_user_question", {
          questions: [
            {
              id: "invalid_q",
              header: "Broken",
              question: "Only one option?",
              options: [{ label: "Only option" }],
            },
          ],
        })
      );
      wrapped.write("data: [DONE]\n\n");
      wrapped.end();
      return;
    }

    // ambiguous, round_cap, timeout, client_abort all emit a valid ask_user_question functionCall.
    const questions = [
      {
        id: "stack",
        header: "Target Stack",
        question: `How should we build "${prompt}"?`,
        multiSelect: false,
        options: [
          {
            label: "Lightweight vanilla HTML + Node",
            description: "Zero build step, instant local startup",
            recommended: true,
          },
          {
            label: "React + Vite + Tailwind",
            description: "Componentized SPA with hot reload",
            recommended: false,
          },
          {
            label: "CLI / Terminal TUI",
            description: "Keyboard-first terminal workflow",
            recommended: false,
          },
        ],
      },
    ];

    wrapped.write(makeSseFunctionCallFrame("ask_user_question", { questions }, `fc-${scenario}`));
    wrapped.write("data: [DONE]\n\n");
    wrapped.end();
  };

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    const pathname = urlObj.pathname;

    if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return fs.createReadStream(INDEX_HTML_PATH).pipe(res);
    }
    if (req.method === "GET" && pathname === "/patches/antigravity/live.css") {
      res.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" });
      return fs.createReadStream(LIVE_CSS_PATH).pipe(res);
    }
    if (req.method === "GET" && pathname === "/patches/antigravity/askUserQuestion.js") {
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" });
      return fs.createReadStream(AUQ_JS_PATH).pipe(res);
    }

    // Real /_agy/ask-user/* endpoints backed by real createQuestionState.
    if (req.method === "GET" && pathname === "/_agy/ask-user/pending") {
      const cid = urlObj.searchParams.get("conversationId") || "";
      return sendJson(res, 200, { pending: getPendingAcrossStates(cid) });
    }
    if (req.method === "POST" && pathname === "/_agy/ask-user/ack") {
      const b = await readJsonBody(req).catch(() => ({}));
      return sendJson(res, 200, { ok: ackAcrossStates(String(b.id || "")) });
    }
    if (req.method === "POST" && pathname === "/_agy/ask-user/answer") {
      const b = await readJsonBody(req).catch(() => ({}));
      const out = answerAcrossStates({
        id: String(b.id || ""),
        answers: b.answers || {},
        skipped: Boolean(b.skipped),
      });
      return sendJson(res, out.ok ? 200 : 404, out);
    }

    if (req.method === "POST" && pathname === "/_agy/dashboard/stream") {
      return handleStream(req, res);
    }
    if (req.method === "GET" && pathname === "/_agy/dashboard/report") {
      const runId = urlObj.searchParams.get("runId") || "";
      const rep = reports.get(runId);
      if (!rep) return sendJson(res, 404, { error: "report_not_found" });
      return sendJson(res, 200, rep);
    }

    sendJson(res, 404, { error: "not_found" });
  });

  server.on("close", () => {
    process.off("unhandledRejection", onUnhandledRejection);
  });

  return {
    server,
    mainState,
    reports,
    start: () =>
      new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.off("error", reject);
          const addr = server.address();
          const actualPort = typeof addr === "object" && addr ? addr.port : port;
          resolve({
            host,
            port: actualPort,
            url: `http://${host}:${actualPort}`,
          });
        });
      }),
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const app = createDashboardServer();
  app.start().then(({ url }) => {
    console.log(`[askuserquestion-dashboard] Listening on ${url}`);
    console.log(`[askuserquestion-dashboard] Serving real patches/antigravity/askUserQuestion.js and live.css directly from disk.`);
  });
}
