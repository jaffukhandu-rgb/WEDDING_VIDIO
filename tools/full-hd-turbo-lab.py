"""Offline Full HD compositor experiment. Never used by the customer API.
Use only trusted local invitation HTML with a single fullscreen 9:16 MP4.
Requires Python Playwright, Chromium, ffmpeg and ffprobe on the developer PC.
"""
import argparse
import base64
import json
import math
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
from playwright.sync_api import sync_playwright

WIDTH, HEIGHT, FPS = 1080, 1920, 30


def probe(path):
    return json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', str(path)
    ], timeout=30))


def render(html, background, output, mode, start=0, seconds=None, audio=None, chromium=None):
    """Reference or experimental hybrid render; no saved source is modified."""
    if mode not in ('reference', 'hybrid'):
        raise ValueError('Unknown render mode')
    if output.exists():
        raise FileExistsError(output)
    info = probe(background)
    stream = next(s for s in info['streams'] if s['codec_type'] == 'video')
    duration = float(stream.get('duration') or info['format']['duration'])
    if not (math.isfinite(duration) and 0 < duration <= 180):
        raise ValueError('Unsupported source duration')
    if stream['width'] * 16 != stream['height'] * 9 or stream.get('sample_aspect_ratio', '1:1') not in ('1:1', 'N/A'):
        raise ValueError('Lab requires a square-pixel portrait 9:16 background')
    if stream.get('side_data_list') and any(s.get('rotation', 0) for s in stream['side_data_list']):
        raise ValueError('Rotated sources are not supported in this lab')
    if not math.isfinite(start) or start < 0 or start >= duration:
        raise ValueError('Invalid start time')
    if seconds is not None and (not math.isfinite(seconds) or seconds <= 0):
        raise ValueError('Invalid render length')
    length = duration - start if seconds is None else min(seconds, duration - start)
    if not math.isfinite(length) or length <= 0:
        raise ValueError('Invalid render length')
    frames = math.ceil(length * FPS - 1e-8)
    length = frames / FPS
    tags = re.findall(r'<video\b[^>]*>', html, re.I)
    if len(tags) != 1 or 'data-wedding-background=' not in tags[0]:
        raise ValueError('Lab requires exactly one marked background video')
    match = re.search(r'\bsrc=["\']([^"\']+)["\']', tags[0])
    if not match or not re.match(r'https?://', match[1]):
        raise ValueError('Background must have a renderer URL')
    url = match[1]
    if background.stat().st_size > 64 * 1024 * 1024:
        raise ValueError('Lab background exceeds 64 MiB')
    source = background.read_bytes()
    output.parent.mkdir(parents=True, exist_ok=True)

    def route(request):
        if request.request.url != url:
            if re.match(r'^(data|blob|about):', request.request.url):
                return request.continue_()
            return request.abort('blockedbyclient')
        headers = {'Accept-Ranges': 'bytes', 'Content-Type': 'video/mp4'}
        span = request.request.headers.get('range')
        if not span:
            return request.fulfill(status=200, headers=headers, body=source)
        r = re.fullmatch(r'bytes=(\d+)-(\d*)', span)
        if r:
            first = int(r[1]); last = min(int(r[2]) if r[2] else len(source)-1, len(source)-1)
            if first <= last:
                headers['Content-Range'] = f'bytes {first}-{last}/{len(source)}'
                return request.fulfill(status=206, headers=headers, body=source[first:last+1])
        return request.fulfill(status=416, headers={'Content-Range': f'bytes */{len(source)}'}, body='')

    with tempfile.TemporaryDirectory(prefix='wedding-hd-') as tmp, sync_playwright() as pw:
        result = Path(tmp) / 'render.mp4'
        browser = pw.chromium.launch(headless=True, **({'executable_path': chromium} if chromium else {}))
        page = browser.new_page(viewport={'width': WIDTH, 'height': HEIGHT}, device_scale_factor=1, is_mobile=True, has_touch=True, service_workers='block')
        page.route('**/*', route)
        page.clock.install()
        page.set_content(html, wait_until='load', timeout=20000)
        page.wait_for_function("document.querySelector('video').readyState >= 2", timeout=20000)
        page.evaluate("document.querySelector('video').pause()")
        page.clock.pause_at(page.evaluate('Date.now()') + 1000)
        cdp = page.context.new_cdp_session(page)
        if mode == 'hybrid':
            # Only supports a full-canvas video and no blending/filter effects.
            page.evaluate('''()=>{const v=document.querySelector('video[data-wedding-background]');
              const r=v.getBoundingClientRect(), s=getComputedStyle(v);
              if(Math.abs(r.width-innerWidth)>1 || Math.abs(r.height-innerHeight)>1 || Math.abs(r.x)>1 || Math.abs(r.y)>1 || s.objectFit!=='contain' || s.filter!=='none' || s.mixBlendMode!=='normal' || s.opacity!=='1' || s.transform!=='none') throw Error('Unsupported video layout');
              let t=0;Object.defineProperty(v,'currentTime',{get:()=>t,set:x=>{t=x},configurable:true});
              v.style.setProperty('visibility','hidden','important');
              for(const e of [document.documentElement,document.body,v.parentElement])e.style.setProperty('background','transparent','important');
              window.__labSeek=ms=>{t=ms/1000;for(const name of ['seeking','timeupdate','seeked'])v.dispatchEvent(new Event(name));};}''')
            cdp.send('Emulation.setDefaultBackgroundColorOverride', {'color': {'r':0,'g':0,'b':0,'a':0}})
        args = ['ffmpeg','-hide_banner','-loglevel','error','-n']
        if mode == 'hybrid':
            args += ['-ss',str(start),'-i',str(background),'-f','image2pipe','-framerate',str(FPS),'-vcodec','png','-i','pipe:0']
        else:
            args += ['-f','image2pipe','-framerate',str(FPS),'-vcodec','mjpeg','-i','pipe:0']
        if audio:
            args += ['-stream_loop','-1','-i',str(audio)]
        if mode == 'hybrid':
            args += ['-filter_complex_threads','2','-filter_complex','[0:v]fps=30,scale=1080:1920,setsar=1[bg];[bg][1:v]overlay=shortest=1[out]','-map','[out]']
        else:
            args += ['-map','0:v:0']
        args += ['-map', '2:a:0' if mode == 'hybrid' else '1:a:0', '-c:a','aac','-b:a','160k','-af',f'afade=t=out:st={max(0,length-3)}:d=3'] if audio else ['-an']
        args += ['-c:v','libx264','-threads','4','-preset','veryfast','-crf','20','-pix_fmt','yuv420p','-r',str(FPS),'-t',str(length),'-movflags','+faststart',str(result)]
        began = time.perf_counter()
        with open(Path(tmp)/'ffmpeg.log','w+b') as log:
            proc = subprocess.Popen(args, stdin=subprocess.PIPE, stderr=log)
            try:
                previous = 0
                for i in range(frames):
                    ms = round(i*1000/FPS)
                    target = min(start + ms/1000, duration-0.001)
                    if ms > previous:
                        page.clock.run_for(ms-previous)
                    previous = ms
                    page.evaluate('ms=>{for(const a of document.getAnimations())if(a instanceof CSSAnimation){a.pause();a.currentTime=ms}}',target*1000)
                    if mode == 'hybrid':
                        page.evaluate('ms=>window.__labSeek(ms)',target*1000)
                        data = base64.b64decode(cdp.send('Page.captureScreenshot',{'format':'png','fromSurface':True,'optimizeForSpeed':True})['data'])
                    else:
                        page.evaluate('t=>{const v=document.querySelector("video");if(Math.abs(v.currentTime-t)>=.001)v.currentTime=t}',target)
                        deadline = time.monotonic()+30
                        while not page.evaluate('t=>{const v=document.querySelector("video");return !v.seeking && v.readyState>=2 && Math.abs(v.currentTime-t)<.002}',target):
                            if time.monotonic() > deadline:
                                raise TimeoutError('Reference video seek stalled')
                            time.sleep(.005)
                        data = page.screenshot(type='jpeg',quality=86,animations='allow',timeout=30000)
                    proc.stdin.write(data)
                proc.stdin.close()
                if proc.wait(timeout=120):
                    log.seek(0); raise RuntimeError(log.read().decode(errors='replace'))
            finally:
                if proc.poll() is None:
                    proc.kill(); proc.wait()
                browser.close()
        elapsed = time.perf_counter()-began
        verified = probe(result)
        v = next(s for s in verified['streams'] if s['codec_type']=='video')
        if (v['width'],v['height'],v['r_frame_rate'],int(v.get('nb_frames',0))) != (WIDTH,HEIGHT,'30/1',frames):
            raise RuntimeError('Output resolution, frame rate or frame count mismatch')
        if audio and not any(s['codec_type']=='audio' for s in verified['streams']):
            raise RuntimeError('Audio missing')
        with result.open('rb') as inp, output.open('xb') as out:
            shutil.copyfileobj(inp,out)
    return {'mode':mode,'frames':frames,'duration':length,'render_seconds':round(elapsed,2),'output':str(output)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('html',type=Path); parser.add_argument('background',type=Path); parser.add_argument('output',type=Path)
    parser.add_argument('--mode',choices=['reference','hybrid'],default='reference')
    parser.add_argument('--start',type=float,default=0); parser.add_argument('--seconds',type=float)
    parser.add_argument('--audio',type=Path); parser.add_argument('--chromium')
    args=parser.parse_args()
    print(json.dumps(render(args.html.read_text(encoding='utf-8-sig'),args.background,args.output,args.mode,args.start,args.seconds,args.audio,args.chromium),indent=2))


if __name__ == '__main__':
    main()
