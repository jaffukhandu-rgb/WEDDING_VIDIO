import { renderDimensions } from "../src/render-output.js";

// Disabled by default. Never let customer requests select a compositor,
// supply a file path, or bypass the server's template approval list.
export function turboConfig(env = process.env) {
  const enabled = env.WEDDING_FULL_HD_TURBO === "1";
  const approved = new Set(String(env.WEDDING_TURBO_APPROVED_HASHES || "")
    .split(",").map(value => value.trim().toLowerCase()).filter(value => /^[a-f0-9]{64}$/.test(value)));
  return { enabled, approved, ...renderDimensions(enabled) };
}

export function canUseHybrid(config, sourceHash, background, html) {
  return config.enabled && Boolean(background) && config.approved.has(sourceHash) &&
    (html.match(/<video\b[^>]*>/gi) || []).length === 1;
}

// Deliberately narrow: approval is still required because arbitrary HTML
// cannot be proven visually equivalent by inspecting its initial CSS alone.
export async function installHybridOverlay(page, expectedUrl) {
  await page.evaluate(url => {
    const videos = document.querySelectorAll("video");
    const video = videos[0];
    if (videos.length !== 1 || !video?.matches("video[data-wedding-background]") ||
        video.currentSrc !== url || video.videoWidth * 16 !== video.videoHeight * 9 ||
        video.videoWidth <= 0 || video.readyState < 2 ||
        innerWidth !== 540 || innerHeight !== 960 || window.__weddingTurboSeek) {
      throw new Error("Unsupported hybrid video source or viewport.");
    }
    const matchesCanvas = () => {
      const rect = video.getBoundingClientRect();
      return Math.abs(rect.x) <= 1 && Math.abs(rect.y) <= 1 &&
        Math.abs(rect.width - innerWidth) <= 1 && Math.abs(rect.height - innerHeight) <= 1;
    };
    const plain = el => {
      const style = getComputedStyle(el);
      return style.opacity === "1" && style.transform === "none" &&
        style.filter === "none" && (!style.backdropFilter || style.backdropFilter === "none") &&
        style.mixBlendMode === "normal" && style.clipPath === "none" &&
        (!style.maskImage || style.maskImage === "none");
    };
    const style = getComputedStyle(video);
    if (!matchesCanvas() || !plain(video) || style.objectFit !== "contain" ||
        style.visibility !== "visible" || style.display === "none") {
      throw new Error("Unsupported hybrid video layout.");
    }
    const ancestors = [];
    for (let el = video.parentElement; el; el = el.parentElement) {
      if (!plain(el) || getComputedStyle(el).backgroundImage !== "none") {
        throw new Error("Unsupported hybrid background effects.");
      }
      ancestors.push(el);
    }
    video.pause();
    let time = 0;
    Object.defineProperty(video, "currentTime", {
      get: () => time, set: value => { time = value; }, configurable: true
    });
    video.style.setProperty("visibility", "hidden", "important");
    for (const el of ancestors) el.style.setProperty("background", "transparent", "important");
    window.__weddingTurboSeek = milliseconds => {
      time = Math.min(milliseconds / 1000, Math.max(0, video.duration - 0.01));
      for (const event of ["seeking", "timeupdate", "seeked"]) video.dispatchEvent(new Event(event));
      if (!matchesCanvas() || getComputedStyle(video).visibility !== "hidden" || !plain(video)) {
        throw new Error("Hybrid layout changed during playback.");
      }
    };
  }, expectedUrl);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  return cdp;
}

export async function captureHybridFrame(page, cdp, timeMs) {
  await page.evaluate(ms => window.__weddingTurboSeek(ms), timeMs);
  const shot = await cdp.send("Page.captureScreenshot", {
    format: "png", fromSurface: true, optimizeForSpeed: true,
    // CDP otherwise captures CSS pixels on mobile-emulated pages.
    clip: { x: 0, y: 0, width: 540, height: 960, scale: 2 }
  });
  const bytes = Buffer.from(shot.data, "base64");
  if (bytes.length < 26 || bytes.readUInt32BE(0) !== 0x89504e47 ||
      bytes.readUInt32BE(16) !== 1080 || bytes.readUInt32BE(20) !== 1920) {
    throw new Error("Hybrid overlay is not a Full HD PNG.");
  }
  return bytes;
}

// JPEG SOF dimensions: validate the actual screenshot raster before encoding.
export function assertFullHdJpeg(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error("Reference frame is not JPEG.");
  }
  let offset = 2;
  while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) break;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4,0xc8,0xcc].includes(marker)) {
      if (length >= 8 && bytes.readUInt16BE(offset + 3) === 1920 &&
          bytes.readUInt16BE(offset + 5) === 1080) return;
      break;
    }
    offset += length;
  }
  throw new Error("Reference frame is not 1080×1920.");
}

export function hybridInputArgs(backgroundPath, fps) {
  // Pin the local MP4 demuxer and disable external media data references.
  return ["-protocol_whitelist", "file,pipe", "-f", "mov", "-enable_drefs", "0",
    "-use_absolute_path", "0", "-i", backgroundPath,
    "-f", "image2pipe", "-framerate", String(fps), "-vcodec", "png", "-i", "pipe:0"];
}

export function hybridVideoArgs(fps) {
  return ["-filter_complex_threads", "2", "-filter_complex",
    "[0:v]fps=" + fps + ",scale=1080:1920:flags=lanczos,setsar=1[bg];[bg][1:v]overlay=shortest=1[out]",
    "-map", "[out]", "-threads", "4"];
}

// FFmpeg progress may arrive in chunks. Require a completed report and
// exactly the planned frame count before exposing a Full HD MP4.
export function createFrameCounter() {
  let pending = "", frames = null, ended = false, invalid = false;
  return {
    push(chunk) {
      if (invalid) return;
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop();
      for (const line of lines) {
        const match = /^frame=\s*(\d+)\s*$/.exec(line);
        if (match) frames = Number(match[1]);
        if (line === "progress=end") ended = true;
      }
      if (pending.length > 4096) { invalid = true; pending = ""; }
    },
    complete(expected) { return !invalid && ended && frames === expected; }
  };
}
