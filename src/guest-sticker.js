// Temporary presentation layer shared by customer preview and export.
export const GUEST_STICKER_STYLES = Object.freeze(["tag", "ribbon", "label"]);
export function validateGuestStickerStyle(value) {
  if (!GUEST_STICKER_STYLES.includes(value)) throw new Error("Choose a supported guest sticker style.");
  return value;
}

export function addGuestSticker(html, name, style = "tag") {
  if (!name) return html;
  validateGuestStickerStyle(style);
  // Serialize data, never insert customer text into executable markup.
  const payload = JSON.stringify({ name, style }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  const script = `<script data-wedding-guest-sticker="v1">
(() => {
  const guest = ${payload};
  const host = document.createElement('aside');
  host.setAttribute('data-wedding-guest-overlay', 'v1');
  host.style.cssText = 'all:initial;position:fixed!important;display:block!important;box-sizing:border-box!important;left:50%!important;bottom:calc((100vh - min(100vh,177.7778vw))/2 + min(6vw,3.375vh))!important;transform:translateX(-50%)!important;width:min(82vw,46.125vh)!important;z-index:2147483647!important;pointer-events:none!important;margin:0!important;padding:0!important;';
  const shadow = host.attachShadow({mode:'open'});
  const css = document.createElement('style');
  css.textContent = ':host{color-scheme:light} .card{box-sizing:border-box;width:100%;padding:.55em .9em .65em;text-align:center;background:#fff0d8;color:#543d28;border:1px solid #ae8d58;font:normal min(4.5vw,2.53125vh)/1.2 Georgia,serif;box-shadow:0 .18em .55em #0004;overflow-wrap:anywhere;white-space:normal;} .caption{display:block;font-size:.68em;letter-spacing:.04em;color:#725535;margin-bottom:.2em} .name{display:block;font-size:1.12em;font-style:italic;font-weight:600;line-height:1.2;unicode-bidi:plaintext} .long .name{font-size:.83em} .tag{clip-path:polygon(5% 0,100% 0,100% 100%,5% 100%,0 50%);padding-left:1.4em;background:linear-gradient(110deg,#ffedce,#dfc397)} .ribbon{background:#e8cda0;clip-path:polygon(0 0,100% 0,96% 50%,100% 100%,0 100%,4% 50%);padding-inline:1.5em} .label{border-radius:.55em;outline:1px solid #ae8d58;outline-offset:-.24em}';
  const card = document.createElement('div');
  card.className = 'card ' + guest.style + (guest.name.length > 36 ? ' long' : '');
  const caption = document.createElement('span');
  caption.className = 'caption';
  caption.textContent = 'Especially for';
  const text = document.createElement('span');
  text.className = 'name';
  text.dir = 'auto';
  text.textContent = guest.name;
  card.append(caption, text);
  shadow.append(css, card);
  const video = document.querySelector('video[data-wedding-background]');
  if (video) {
    // Follow the actual playhead, including pause, seek, restart and export.
    host.style.setProperty('animation', 'none', 'important');
    const sync = () => {
      const time = video.currentTime;
      const visible = video.readyState >= 2 && Number.isFinite(time) && time < 4;
      host.style.setProperty('visibility', visible ? 'visible' : 'hidden', 'important');
      host.style.setProperty('opacity', visible ? String(Math.min(1, Math.max(0, (4-time)/.4))) : '0', 'important');
    };
    for (const event of ['loadeddata','timeupdate','seeking','seeked','playing','pause','ended','emptied','error']) video.addEventListener(event, sync);
    if (typeof video.requestVideoFrameCallback === 'function') {
      const frame = () => { sync(); video.requestVideoFrameCallback(frame); };
      video.requestVideoFrameCallback(frame);
    }
    sync();
  } else {
    // CSSAnimation is explicitly sought by the existing frame renderer.
    const timing = document.createElement('style');
    timing.textContent = '@keyframes weddingGuestStickerV1{0%,90%{opacity:1;visibility:visible}100%{opacity:0;visibility:hidden}}';
    document.head.append(timing);
    host.style.setProperty('animation', 'weddingGuestStickerV1 4s linear both', 'important');
  }
  document.body.append(host);
})();
</script>`;
  // Insert once into prepared output, never the saved template source.
  const bodyEnd = [...html.matchAll(/<\/body\s*>/gi)].at(-1);
  const htmlEnd = [...html.matchAll(/<\/html\s*>/gi)].at(-1);
  const index = (bodyEnd || htmlEnd)?.index ?? html.length;
  return html.slice(0, index) + script + html.slice(index);
}
