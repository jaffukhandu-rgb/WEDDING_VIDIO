// Keep the first close pending after the browser transport disconnects.
import { chromium } from "playwright";
import { EventEmitter, once } from "node:events";

const schedule = globalThis.setTimeout;
globalThis.setTimeout = (callback, ms, ...args) =>
  schedule(callback, callback.name === "expireRender" && ms === 600_000 ? 10 : ms, ...args);

let closeCalls = 0;
chromium.launch = async () => {
  let disconnect;
  const browser = new EventEmitter();
  browser.newPage = () => new Promise((_, reject) => { disconnect = reject; });
  browser.close = async () => {
    if (++closeCalls > 1) return;
    const release = once(process, "message");
    browser.emit("disconnected");
    disconnect(new Error("Fixture browser disconnected"));
    await release;
    process.send({ closeCalls });
  };
  return browser;
};
await import("../../server/render-server.js");
