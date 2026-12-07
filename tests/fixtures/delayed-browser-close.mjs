// Keep the first close pending after the browser transport disconnects.
import { chromium } from "playwright";
import { EventEmitter, once } from "node:events";

const schedule = globalThis.setTimeout;
globalThis.setTimeout = (callback, ms, ...args) =>
  schedule(callback, callback.name === "expireRender" ? 10 : ms, ...args);

let closeCalls = 0;
chromium.launch = async () => {
  let disconnect;
  const browser = new EventEmitter();
  return Object.assign(browser, {
    newPage() {
      return new Promise((_, reject) => { disconnect = reject; });
    },
    async close() {
      if (++closeCalls > 1) return;
      browser.emit("disconnected");
      disconnect(new Error("Fixture browser disconnected"));
      await once(process, "message");
      process.send({ closeCalls });
    }
  });
};
await import("../../server/render-server.js");
