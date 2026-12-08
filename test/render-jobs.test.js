import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, access } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RenderJobStore } from "../server/render-jobs.js";
import { requestRenderResult } from "../src/render-job-client.js";

test("Detached jobs are role-private, bounded and cleaned after delivery", async () => {
  const jobs = new RenderJobStore({ maxJobs: 1 });
  const id = randomUUID();
  const job = jobs.create(id, true);
  assert.ok(job);
  assert.equal(jobs.get(id, false), null);
  assert.equal(jobs.get(randomUUID(), true), null);
  assert.equal(jobs.create(id, true), null);
  assert.equal(jobs.create(randomUUID(), false), null);
  assert.equal(jobs.create("bad", true), null);
  const workDir = await mkdtemp(join(tmpdir(), "render-job-test-"));
  const outputPath = join(workDir, "video.mp4");
  await writeFile(outputPath, "test");
  assert.equal(jobs.ready(job, { workDir, outputPath, duration: 40, totalFrames: 1200 }), true);
  assert.equal(jobs.get(id, true).state, "ready");
  await jobs.remove(job);
  await assert.rejects(access(outputPath));
  assert.equal(jobs.get(id, true), null);
});

test("Cancellation retains the running slot until renderer cleanup", async () => {
  const jobs = new RenderJobStore({ maxJobs: 1 });
  const job = jobs.create(randomUUID(), false);
  let calls = 0;
  job.onCancel = () => { calls++; };
  jobs.cancel(job);
  jobs.cancel(job);
  assert.equal(calls, 1);
  assert.equal(jobs.create(randomUUID(), false), null);
  assert.equal(jobs.ready(job, {}), false);
  jobs.fail(job, "Canceled");
  assert.equal(job.state, "failed");
  await jobs.remove(job);
  assert.equal(jobs.jobs.size, 0);
});

test("Client starts once, polls, downloads separately and supports old API", async () => {
  const oldFetch = globalThis.fetch;
  const id = randomUUID();
  const headers = { "X-Render-Job": id };
  const signal = new AbortController().signal;
  const calls = [], progress = [];
  try {
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      if (calls.length === 1) return Response.json({ jobId: id }, { status: 202 });
      if (calls.length === 2) return Response.json({ phase: "rendering", frame: 10, totalFrames: 20 });
      if (calls.length === 3) return Response.json({ phase: "ready" });
      return new Response("mp4", { headers: { "Content-Type": "video/mp4", "X-Render-Duration": "40" } });
    };
    const result = await requestRenderResult({ apiRoot: "https://example.test", customer: true,
      headers, body: "{}", signal, onProgress: p => progress.push(p.frame), pollInterval: 0 });
    assert.equal(result.headers.get("X-Render-Duration"), "40");
    assert.deepEqual(progress, [10]);
    assert.equal(calls[0].options.headers["X-Render-Mode"], "job");
    assert.equal(calls[1].url, "https://example.test/api/customer/render/progress");
    assert.equal(calls[3].url, "https://example.test/api/customer/render/result");
    assert.equal(calls.filter(c => c.options.method === "POST").length, 1);
    globalThis.fetch = async () => new Response("legacy", { headers: { "Content-Type": "video/mp4" } });
    assert.equal(await (await requestRenderResult({ apiRoot: "", customer: false, headers, body: "{}", signal })).text(), "legacy");
  } finally { globalThis.fetch = oldFetch; }
});

test("Failed job reports the error and cancels without a second render", async () => {
  const oldFetch = globalThis.fetch;
  const id = randomUUID();
  const calls = [];
  try {
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      if (calls.length === 1) return Response.json({ jobId: id }, { status: 202 });
      if (calls.length === 2) return Response.json({ phase: "failed", error: "Encoding failed" });
      return new Response(null, { status: 204 });
    };
    await assert.rejects(requestRenderResult({ apiRoot: "", customer: false, headers: {
      "X-Render-Job": id, "X-Admin-Key": "test"
    }, body: "{}", signal: new AbortController().signal }), /Encoding failed/);
    assert.equal(calls[2].url, "/api/render/job/" + id);
    assert.equal(calls[2].options.method, "DELETE");
  } finally { globalThis.fetch = oldFetch; }
});
