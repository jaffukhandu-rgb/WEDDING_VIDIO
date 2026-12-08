// A short start request, bounded polling and a separate MP4 download.
// The old direct-MP4 response is still supported during a rolling deployment.
function waitForPoll(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function requestRenderResult({
  apiRoot, customer, headers, body, signal, onProgress = () => {}, pollInterval = 1200
}) {
  const id = headers["X-Render-Job"];
  const endpoint = apiRoot + (customer ? "/api/customer/render" : "/api/render");
  const suffix = customer ? "" : "/" + encodeURIComponent(id);
  const progressUrl = endpoint + "/progress" + suffix;
  const resultUrl = endpoint + "/result" + suffix;
  const cancelUrl = endpoint + "/job" + suffix;
  let completed = false;
  try {
    const start = await fetch(endpoint, {
      method: "POST", headers: { ...headers, "X-Render-Mode": "job" },
      body, signal, cache: "no-store"
    });
    if (start.status !== 202) {
      completed = true;
      return start;
    }
    const accepted = await start.json();
    if (accepted.jobId !== id) throw new Error("Unexpected render job response.");
    let failureSince = null;
    while (true) {
      signal.throwIfAborted();
      let response;
      try {
        response = await fetch(progressUrl, { headers, signal, cache: "no-store" });
      } catch (error) {
        if (signal.aborted) throw error;
        failureSince ??= Date.now();
        if (Date.now() - failureSince > 60_000) throw new Error("Lost connection to the video service. Please retry.");
        await waitForPoll(pollInterval, signal);
        continue;
      }
      if (response.status >= 500) {
        failureSince ??= Date.now();
        if (Date.now() - failureSince > 60_000) throw new Error("Video service unavailable. Please retry.");
        await waitForPoll(pollInterval, signal);
        continue;
      }
      if (!response.ok) throw new Error("Render job expired or unavailable. Please generate again.");
      failureSince = null;
      const progress = await response.json();
      if (progress.phase === "failed") throw new Error(progress.error || "Video rendering failed. Please retry.");
      if (progress.phase === "ready") {
        const result = await fetch(resultUrl, { headers, signal, cache: "no-store" });
        completed = result.ok;
        return result;
      }
      onProgress(progress);
      await waitForPoll(pollInterval, signal);
    }
  } finally {
    if (!completed) {
      // Explicit cancellation is best-effort; server-side leases also clean
      // abandoned work when a tab or network connection disappears.
      void fetch(cancelUrl, { method: "DELETE", headers, keepalive: true, cache: "no-store" }).catch(() => {});
    }
  }
}
