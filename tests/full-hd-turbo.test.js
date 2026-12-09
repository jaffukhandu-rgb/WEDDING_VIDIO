import test from "node:test";
import assert from "node:assert/strict";
import { readRenderDimensions, renderDimensions } from "../src/render-output.js";
import { turboConfig, canUseHybrid, hybridInputArgs, hybridVideoArgs, createFrameCounter, captureHybridFrame, assertFullHdJpeg } from "../server/full-hd-turbo.js";

const hash = "a".repeat(64);
const html = '<video data-wedding-background="example"></video>';
const background = { id: "example" };
const enabled = () => turboConfig({ WEDDING_FULL_HD_TURBO: "1", WEDDING_TURBO_APPROVED_HASHES: hash });

test("flag is strictly disabled by default", () => {
  for (const value of [undefined, "", "0", "false", "true", "yes"]) {
    const profile = turboConfig({ WEDDING_FULL_HD_TURBO: value, WEDDING_TURBO_APPROVED_HASHES: hash });
    assert.equal(profile.enabled, false);
    assert.deepEqual({width:profile.width,height:profile.height,scale:profile.scale}, renderDimensions());
    assert.equal(canUseHybrid(profile, hash, background, html), false);
  }
});
test("Full HD needs an approved exact source and one video for hybrid", () => {
  const profile = enabled();
  assert.equal(profile.width, 1080);
  assert.equal(profile.height, 1920);
  assert.equal(profile.scale, 2);
  assert.equal(canUseHybrid(profile, hash, background, html), true);
  assert.equal(canUseHybrid(profile, "b".repeat(64), background, html), false);
  assert.equal(canUseHybrid(profile, hash, null, html), false);
  assert.equal(canUseHybrid(profile, hash, background, html + "<video></video>"), false);
  assert.equal(canUseHybrid(turboConfig({WEDDING_FULL_HD_TURBO:"1"}), hash, background, html), false);
  assert.equal(turboConfig({WEDDING_TURBO_APPROVED_HASHES:"bad," + hash.toUpperCase() + "," + hash}).approved.size, 1);
});
test("strict dimension headers keep old backends compatible", () => {
  const headers = (w,h) => ({get:key => key === "X-Render-Width" ? w : h});
  assert.deepEqual(readRenderDimensions(headers(null,null)),renderDimensions());
  assert.deepEqual(readRenderDimensions(headers("540","960")),renderDimensions());
  assert.deepEqual(readRenderDimensions(headers("1080","1920")),renderDimensions(true));
  for (const pair of [["1080",null],["540","1920"],["720","1280"],["1080.0","1920"]]) {
    assert.throws(()=>readRenderDimensions(headers(...pair)));
  }
});
test("hybrid FFmpeg input and output are local and Full HD", () => {
  const input = hybridInputArgs("background.mp4",30);
  assert.equal(input[input.indexOf("-protocol_whitelist")+1],"file,pipe");
  assert.equal(input[input.indexOf("-enable_drefs")+1],"0");
  assert.equal(input[input.indexOf("-use_absolute_path")+1],"0");
  assert.ok(hybridVideoArgs(30).join(" ").includes("fps=30,scale=1080:1920"));
});
test("hybrid progress rejects incomplete or short output", () => {
  const count = createFrameCounter();
  count.push("frame=1"); count.push("50\nprogress=continue\n");
  assert.equal(count.complete(150),false);
  count.push("frame=150\r\nprogress=end\r\n");
  assert.equal(count.complete(150),true);
  assert.equal(count.complete(151),false);
  const bad = createFrameCounter(); bad.push("x".repeat(4097)); bad.push("\nframe=150\nprogress=end\n");
  assert.equal(bad.complete(150),false);
});
test("capture uses matching virtual time and rejects the wrong raster size", async () => {
  let time, options;
  const page = {evaluate:async (_fn,ms)=>{time=ms;}};
  const png = Buffer.alloc(26);
  png.writeUInt32BE(0x89504e47,0); png.writeUInt32BE(1080,16); png.writeUInt32BE(1920,20);
  const cdp = {send:async (method,args)=>{assert.equal(method,"Page.captureScreenshot");options=args;return {data:png.toString("base64")};}};
  assert.deepEqual(await captureHybridFrame(page,cdp,1500),png);
  assert.equal(time,1500);
  assert.equal(options.format,"png");
  assert.deepEqual(options.clip,{x:0,y:0,width:540,height:960,scale:2});
  png.writeUInt32BE(540,16);
  await assert.rejects(()=>captureHybridFrame(page,cdp,1500),/Full HD PNG/);
});

test("Full HD fallback rejects a wrong or truncated JPEG raster", () => {
  // Minimal SOF header: only dimensions are read; real JPEGs are browser-produced.
  const header = Buffer.from([255,216,255,192,0,8,8,7,128,4,56,1]);
  assert.doesNotThrow(() => assertFullHdJpeg(header));
  header.writeUInt16BE(540,9);
  assert.throws(() => assertFullHdJpeg(header), /1080×1920/);
  assert.throws(() => assertFullHdJpeg(Buffer.from("bad")));
  assert.throws(() => assertFullHdJpeg(header.subarray(0,9)));
});
