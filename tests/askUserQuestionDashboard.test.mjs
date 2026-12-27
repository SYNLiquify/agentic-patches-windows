import test from "node:test";
import assert from "node:assert/strict";
import { createDashboardServer } from "../tools/askuserquestion-dashboard/server.mjs";

async function postStreamAndRead(baseUrl, payload, { signal } = {}) {
  const resp = await fetch(`${baseUrl}/_agy/dashboard/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  const text = await resp.text();
  return { status: resp.status, text };
}

async function waitForPending(baseUrl, conversationId, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const r = await fetch(`${baseUrl}/_agy/ask-user/pending?conversationId=${encodeURIComponent(conversationId)}`);
    const data = await r.json();
    if (Array.isArray(data.pending) && data.pending.length > 0) return data.pending[0];
    await new Promise((res) => setTimeout(res, 20));
  }
  return null;
}

async function getReport(baseUrl, runId) {
  const r = await fetch(`${baseUrl}/_agy/dashboard/report?runId=${encodeURIComponent(runId)}`);
  assert.equal(r.status, 200);
  return r.json();
}

test("askuserquestion-dashboard serves real assets from disk and passes all 6 scenarios", async () => {
  const app = createDashboardServer({ port: 0 });
  const { url } = await app.start();
  try {
    // 0. Serves index.html, real live.css, and real askUserQuestion.js directly from disk.
    const [rHtml, rCss, rJs] = await Promise.all([
      fetch(`${url}/`),
      fetch(`${url}/patches/antigravity/live.css`),
      fetch(`${url}/patches/antigravity/askUserQuestion.js`),
    ]);
    assert.equal(rHtml.status, 200);
    assert.equal(rCss.status, 200);
    assert.equal(rJs.status, 200);
    assert.match(await rCss.text(), /\.agy-ask-user-picker/);
    assert.match(await rJs.text(), /wrapResWithAskUserQuestionPause/);

    // 1. Ambiguous prompt -> picker appears, answer folds into original turn on same stream.
    {
      const runId = "test-ambig";
      const cid = "cid-ambig";
      const streamPromise = postStreamAndRead(url, {
        scenario: "ambiguous",
        prompt: "build me a dashboard",
        conversationId: cid,
        runId,
      });
      const pending = await waitForPending(url, cid);
      assert.ok(pending && pending.id, "ambiguous scenario must enqueue a pending question");
      const ackRes = await fetch(`${url}/_agy/ask-user/ack`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: pending.id }),
      });
      assert.equal((await ackRes.json()).ok, true);
      const ansRes = await fetch(`${url}/_agy/ask-user/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: pending.id, answers: { stack: "Custom SvelteKit" }, skipped: false }),
      });
      assert.equal(ansRes.status, 200);
      const { text } = await streamPromise;
      assert.match(text, /Custom SvelteKit/);
      assert.doesNotMatch(text, /"functionCall"/);
      const rep = await getReport(url, runId);
      assert.equal(rep.allPassed, true, `ambiguous invariants failed: ${JSON.stringify(rep.invariants)}`);
    }

    // 2. Clear prompt -> no picker.
    {
      const runId = "test-clear";
      const { text } = await postStreamAndRead(url, {
        scenario: "clear",
        prompt: "what is 2 + 2?",
        conversationId: "cid-clear",
        runId,
      });
      assert.match(text, /2 \+ 2 = 4/);
      const rep = await getReport(url, runId);
      assert.equal(rep.allPassed, true, `clear invariants failed: ${JSON.stringify(rep.invariants)}`);
    }

    // 3. Invalid tool args -> no picker, error functionResponse folded.
    {
      const runId = "test-invalid";
      const { text } = await postStreamAndRead(url, {
        scenario: "invalid_args",
        prompt: "bad args test",
        conversationId: "cid-invalid",
        runId,
      });
      assert.match(text, /Invalid ask_user_question arguments/i);
      const rep = await getReport(url, runId);
      assert.equal(rep.allPassed, true, `invalid_args invariants failed: ${JSON.stringify(rep.invariants)}`);
    }

    // 4. Round cap -> 3rd call refused with round-cap error, no 3rd picker.
    {
      const runId = "test-roundcap";
      const { text } = await postStreamAndRead(url, {
        scenario: "round_cap",
        prompt: "third round test",
        conversationId: "cid-roundcap",
        runId,
      });
      assert.match(text, /round cap/i);
      const rep = await getReport(url, runId);
      assert.equal(rep.allPassed, true, `round_cap invariants failed: ${JSON.stringify(rep.invariants)}`);
    }

    // 5. Timeout (shortened 120ms for test) -> auto-resumes with timedOut: true.
    {
      const runId = "test-timeout";
      const { text } = await postStreamAndRead(url, {
        scenario: "timeout",
        prompt: "timeout test",
        conversationId: "cid-timeout",
        runId,
        timeoutMs: 120,
      });
      assert.match(text, /Resumed after timeout/i);
      const rep = await getReport(url, runId);
      assert.equal(rep.allPassed, true, `timeout invariants failed: ${JSON.stringify(rep.invariants)}`);
    }

    // 6. Client abort mid-question -> no dangling pending, no unhandled rejection.
    {
      const runId = "test-abort";
      const cid = "cid-abort";
      const ac = new AbortController();
      const streamPromise = postStreamAndRead(
        url,
        {
          scenario: "client_abort",
          prompt: "abort test",
          conversationId: cid,
          runId,
        },
        { signal: ac.signal }
      ).catch((err) => ({ aborted: err?.name === "AbortError" }));

      const pending = await waitForPending(url, cid);
      assert.ok(pending && pending.id, "client_abort scenario must enqueue a pending question before abort");
      ac.abort();
      await streamPromise;
      await new Promise((r) => setTimeout(r, 80));
      const rep = await getReport(url, runId);
      assert.equal(rep.allPassed, true, `client_abort invariants failed: ${JSON.stringify(rep.invariants)}`);
    }
  } finally {
    await app.stop();
  }
});
