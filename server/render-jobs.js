import { rm } from "node:fs/promises";

// Private, bounded, process-local jobs. No customer information is stored in
// the database and no new service or permanent video storage is required.
export const validRenderJobId = id => typeof id === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id);

export class RenderJobStore {
  constructor({ maxJobs = 3, leaseMs = 120_000, ttlMs = 300_000 } = {}) {
    this.jobs = new Map();
    this.maxJobs = maxJobs;
    this.leaseMs = leaseMs;
    this.ttlMs = ttlMs;
  }

  create(id, customer) {
    if (!validRenderJobId(id) || this.jobs.has(id) || this.jobs.size >= this.maxJobs) return null;
    const job = { id, customer, state: "running", canceled: false, timer: null };
    this.jobs.set(id, job);
    this.touch(job);
    return job;
  }

  get(id, customer) {
    const job = this.jobs.get(id);
    return job?.customer === customer ? job : null;
  }

  touch(job) {
    if (job.state !== "running" || job.canceled) return;
    clearTimeout(job.timer);
    job.timer = setTimeout(() => this.cancel(job), this.leaseMs);
    job.timer.unref?.();
  }

  cancel(job) {
    if (job.state !== "running" || job.canceled) return;
    job.canceled = true;
    clearTimeout(job.timer);
    job.onCancel?.();
  }

  expire(job) {
    clearTimeout(job.timer);
    job.timer = setTimeout(() => { void this.remove(job); }, this.ttlMs);
    job.timer.unref?.();
  }

  ready(job, result) {
    if (job.state !== "running" || job.canceled) return false;
    job.state = "ready";
    job.result = result;
    delete job.onCancel;
    this.expire(job);
    return true;
  }

  fail(job, error) {
    if (job.state !== "running") return;
    job.state = "failed";
    job.error = error;
    delete job.onCancel;
    this.expire(job);
  }

  async remove(job) {
    if (this.jobs.get(job.id) !== job || job.state === "running") return;
    // Keep the slot until cleanup settles, and never delete another job's file.
    if (job.removing) return;
    job.removing = true;
    clearTimeout(job.timer);
    if (job.result?.workDir) {
      try { await rm(job.result.workDir, { recursive: true, force: true }); }
      catch {
        job.removing = false;
        this.expire(job);
        return;
      }
    }
    if (this.jobs.get(job.id) === job) this.jobs.delete(job.id);
  }
}
