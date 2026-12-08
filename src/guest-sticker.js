// Temporary presentation layer shared by customer preview and export.
export const GUEST_STICKER_STYLES = Object.freeze(["tag", "ribbon", "label"]);
export function validateGuestStickerStyle(value) {
  if (!GUEST_STICKER_STYLES.includes(value)) throw new Error("Choose a supported guest sticker style.");
  return value;
}

export const DEFAULT_GUEST_STICKER_POSITION = Object.freeze({ x: 0.5, y: 1 });
export function validateGuestStickerPosition(position) {
  if (!position || Object.getPrototypeOf(position) !== Object.prototype ||
      Object.keys(position).length !== 2 || !Object.hasOwn(position, "x") || !Object.hasOwn(position, "y") ||
      ![position.x, position.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
    throw new Error("Choose a guest sticker position inside the invitation.");
  }
  return { x: position.x, y: position.y };
}

export function addGuestSticker(html, name, style = "tag", position = DEFAULT_GUEST_STICKER_POSITION, editing = false) {
  if (!name) return html;
  validateGuestStickerStyle(style);
  // Serialize data, never insert customer text into executable markup.
  const payload = JSON.stringify({ name, style, position: validateGuestStickerPosition(position), editing: editing === true }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  const script = `<script data-wedding-guest-sticker="v1">
(() => {
  const guest = ${payload};
  const host = document.createElement('aside');
  host.setAttribute('data-wedding-guest-overlay', 'v1');
  host.style.cssText = 'all:initial;position:fixed!important;display:block!important;box-sizing:border-box!important;left:50%!important;bottom:calc((100vh - min(100vh,177.7778vw))/2 + min(6vw,3.375vh))!important;transform:translateX(-50%)!important;width:min(82vw,46.125vh)!important;z-index:2147483647!important;pointer-events:none!important;margin:0!important;padding:0!important;';
  // Coordinates cover the available travel inside the centered 9:16 canvas.
  // The default (0.5, 1) matches the previous bottom-center placement.
  let position = guest.position;
  const place = () => {
    const x = position.x, y = position.y;
    host.style.setProperty('left', 'calc((100vw - min(100vw,56.25vh))/2 + min(2vw,1.125vh) + min(96vw,54vh)*'+x+')', 'important');
    host.style.setProperty('top', 'calc((100vh - min(100vh,177.7778vw))/2 + min(6vw,3.375vh) + min(165.7778vw,93.25vh)*'+y+')', 'important');
    host.style.setProperty('bottom', 'auto', 'important');
    host.style.setProperty('transform', 'translate('+(-100*x)+'%,'+(-100*y)+'%)', 'important');
  };
  place();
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
  if (guest.editing) {
    // Only the browser's temporary editor uses this branch, never MP4 export.
    host.style.setProperty('animation', 'none', 'important');
    host.style.setProperty('visibility', 'visible', 'important');
    host.style.setProperty('opacity', '1', 'important');
    host.style.setProperty('pointer-events', 'auto', 'important');
    host.style.setProperty('touch-action', 'none', 'important');
    host.style.setProperty('user-select', 'none', 'important');
    host.style.setProperty('cursor', 'grab', 'important');
    host.tabIndex = 0;
    host.setAttribute('role', 'group');
    host.setAttribute('aria-label', 'Move guest sticker using touch, mouse or arrow keys');
    css.textContent += ':host(:focus-visible){outline:2px solid #ffffff!important;outline-offset:4px!important}';
    const clamp = value => Math.max(0, Math.min(1, value));
    const move = (x, y) => {
      position = {x:clamp(x), y:clamp(y)};
      place();
      window.parent.postMessage({type:'wedding:guest-sticker-position', position}, '*');
    };
    let drag = null;
    host.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      const rect = host.getBoundingClientRect();
      const width = Math.min(innerWidth, innerHeight * 9/16), height = width * 16/9;
      drag = {id:event.pointerId, x:event.clientX, y:event.clientY, start:position,
        travelX:Math.max(1,width*.96-rect.width), travelY:Math.max(1,height-width*.12-rect.height)};
      host.setPointerCapture(event.pointerId);
      host.focus({preventScroll:true});
      host.style.setProperty('cursor','grabbing','important');
      event.preventDefault();
      event.stopPropagation();
    });
    host.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.id) return;
      move(drag.start.x+(event.clientX-drag.x)/drag.travelX, drag.start.y+(event.clientY-drag.y)/drag.travelY);
      event.stopPropagation();
    });
    const finish = event => {
      if (!drag || event.pointerId !== drag.id) return;
      drag = null;
      host.style.setProperty('cursor','grab','important');
    };
    for (const event of ['pointerup','pointercancel','lostpointercapture']) host.addEventListener(event,finish);
    host.addEventListener('keydown', event => {
      const offsets = {ArrowLeft:[-.05,0],ArrowRight:[.05,0],ArrowUp:[0,-.05],ArrowDown:[0,.05]};
      if (!Object.hasOwn(offsets,event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const [dx,dy] = offsets[event.key];
      move(position.x+dx,position.y+dy);
    });
    if (video) {
      // Keep the opening footage available for placement, even after four seconds.
      const opening = () => {
        video.pause();
        if (Number.isFinite(video.duration) && video.duration > 0) video.currentTime = Math.min(1,video.duration/2);
      };
      if (video.readyState >= 1) opening();
      else video.addEventListener('loadedmetadata',opening,{once:true});
      video.addEventListener('playing',()=>video.pause());
    } else {
      const opening = () => requestAnimationFrame(() => {
        for (const animation of document.getAnimations()) {
          if (animation instanceof CSSAnimation) {
            animation.pause();
            animation.currentTime = 1000;
          }
        }
      });
      if (document.readyState === 'complete') opening();
      else window.addEventListener('load',opening,{once:true});
    }
  } else if (video) {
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
