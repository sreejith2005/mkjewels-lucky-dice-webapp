import { createRenderer } from './slideshow-gl.js';

const FADE_SECONDS = 0.9;   // plain crossfade: matches the transition in app.css (.show-pic)
const SLOW_FRAME = 0.05, SLOW_LIMIT = 2;   // two transitions in a row under 20 fps: use the crossfade instead
const HOLD_FRAME = 30;      // ms: a held picture moves slowly, so it is drawn at about 30 fps
const ease = (t) => 0.65 * t + 0.35 * t * t * (3 - 2 * t);   // nearly even, so the whole transition is seen

/**
 * Timed slideshow. The pictures are stacked <img>s that crossfade; when WebGL is available (and motion isn't
 * reduced) a canvas above them draws the effects. If the canvas ever fails, the crossfade is already underneath.
 * A picture never leaves until the next one has loaded.
 */
export function createSlideshow(root, { slides, transition, reduced = false }) {
  const n = slides.length;
  const stage = root.querySelector('[data-stage]'), bars = root.querySelector('[data-bars]'), toggle = root.querySelector('[data-toggle]');
  const loaded = new Array(n).fill(false);
  let cur = -1, next = -1, queued = -1;
  let t = 0, age = 0, clock = 0;   // seconds: in this hold or transition; since `cur` began to appear; in total
  let showing = false, paused = false, held = false, raf = 0, last = 0, lastDraw = 0;
  let canvas = null, gl = null, frames = 0, frameTime = 0, slow = 0, loading = false;

  const imgs = slides.map((s) => {
    const img = new Image();
    img.className = 'show-pic'; img.alt = s.alt; img.decoding = 'async'; img.draggable = false;
    img.setAttribute('aria-hidden', 'true');
    stage.append(img);
    return img;
  });
  const fills = slides.map((s, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'show-bar'; b.setAttribute('aria-label', `Picture ${i + 1} of ${n}`);
    b.innerHTML = '<span><i></i></span>';
    b.addEventListener('click', () => goTo(i));
    bars.append(b);
    return b.querySelector('i');
  });

  /* ---------- loading ---------- */
  const fetchPic = (i) => new Promise((resolve) => {
    const img = imgs[i];
    img.onload = () => (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(() => resolve(true));
    img.onerror = () => resolve(false);
    if (i === 0) img.fetchPriority = 'high';
    img.src = slides[i].src;
  });
  /** One at a time, in order. Any that failed are tried again the next time home opens. */
  async function load() {
    if (loading) return;
    loading = true;
    for (let i = 0; i < n; i++) {
      if (loaded[i] || !(await fetchPic(i))) continue;
      loaded[i] = true;
      if (cur < 0) { cur = i; t = age = 0; mark(i); startGl(); }
      else upload(i);
    }
    loading = false;
  }

  /* ---------- WebGL ---------- */
  function upload(i) { if (gl && loaded[i] && !gl.has(i)) { try { gl.upload(i, imgs[i]); } catch (e) { stopGl(); } } }
  function stopGl() { gl = null; if (canvas) canvas.hidden = true; }
  function buildGl() {
    try { gl = createRenderer(canvas, slides); } catch (e) { console.warn(e); gl = null; }
    if (!gl) return;
    slides.forEach((s, i) => upload(i));
    if (!gl) return;
    canvas.hidden = false;
    gl.resize(); draw();
  }
  function startGl() {
    if (reduced || canvas) return;
    canvas = document.createElement('canvas');
    canvas.className = 'show-canvas'; canvas.hidden = true; canvas.setAttribute('aria-hidden', 'true');
    stage.append(canvas);
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); stopGl(); });
    canvas.addEventListener('webglcontextrestored', () => { if (slow < SLOW_LIMIT) buildGl(); });
    if (window.ResizeObserver) new ResizeObserver(redraw).observe(stage);
    addEventListener('resize', redraw);   // also covers moving to a screen with a different pixel ratio
    buildGl();
  }
  function redraw() { if (gl && showing) { gl.resize(); draw(); } }

  /** Slow zoom over the picture's whole time on screen, and one sweep of light once it has settled. */
  function camera(i, a, settled) {
    const life = slides[i].seconds + transition * 2;
    return { i, zoom: 1 + 0.03 * Math.min(1, a / life), sweep: -0.5 + 2.5 * Math.min(1, Math.max(0, (settled - 0.35) / 1.9)) };
  }
  function draw() {
    if (!gl || cur < 0) return;
    const moving = next >= 0;
    const a = camera(cur, age, moving ? 9 : t);
    gl.draw({
      a, b: moving ? camera(next, t, 0) : a, p: moving ? ease(Math.min(1, t / transition)) : 0,
      enter: moving ? slides[next].enter : 'fade', time: clock
    });
    lastDraw = performance.now();
  }

  /* ---------- timing ---------- */
  function mark(i) {
    imgs.forEach((img, k) => { img.classList.toggle('on', k === i); img.setAttribute('aria-hidden', String(k !== i)); });
    fills.forEach((f, k) => {
      const b = f.closest('button');
      f.style.transform = `scaleX(${k < i ? 1 : 0})`;
      if (k === i) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
  }
  function begin(i) {
    next = i; t = 0; frames = frameTime = 0;
    mark(i);
  }
  function arrive() {
    if (gl && frames > 10) {
      slow = frameTime / frames > SLOW_FRAME ? slow + 1 : 0;
      if (slow >= SLOW_LIMIT) stopGl();
    }
    age = t; cur = next; next = -1; t = 0;
    if (queued >= 0 && queued !== cur) begin(queued);
    queued = -1;
  }
  /** The next picture that has loaded, skipping any that failed. -1 while it is still loading. */
  function following() {
    for (let k = 1; k < n; k++) {
      const i = (cur + k) % n;
      if (loaded[i]) return i;
      if (loading) return -1;
    }
    return -1;
  }
  function goTo(i) {
    if (cur < 0 || !loaded[i]) return;
    if (next >= 0) queued = i;
    else if (i !== cur) begin(i);
    else { t = 0; fills[i].style.transform = 'scaleX(0)'; }   // start this picture's time again
  }
  function step(by) {
    const from = queued >= 0 ? queued : next >= 0 ? next : cur;
    for (let k = 1; k < n; k++) {
      const i = (((from + by * k) % n) + n) % n;
      if (loaded[i]) { goTo(i); return; }
    }
  }
  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));   // coming back to the tab never skips ahead
    last = now;
    if (cur < 0) return;
    if (next >= 0) {   // a transition always finishes, even when paused
      t += dt; age += dt; clock += dt; frames++; frameTime += dt;
      if (t >= (gl ? transition : FADE_SECONDS)) arrive();
      draw();
      return;
    }
    if (paused || held) return;
    t += dt; age += dt; clock += dt;
    const total = slides[cur].seconds;
    fills[cur].style.transform = `scaleX(${Math.min(1, t / total)})`;
    if (t >= total) { const i = following(); if (i >= 0) begin(i); }
    if (next >= 0 || now - lastDraw >= HOLD_FRAME) draw();
  }

  /* ---------- controls: pause button, bars, swipe, press and hold ---------- */
  function paintToggle() {
    toggle.setAttribute('aria-label', paused ? 'Play the slideshow' : 'Pause the slideshow');
    toggle.classList.toggle('paused', paused);
  }
  toggle.addEventListener('click', () => { paused = !paused; paintToggle(); });

  let press = null;
  const release = () => { if (press) clearTimeout(press.timer); press = null; held = false; };
  stage.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button) return;
    release();
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, timer: setTimeout(() => { held = true; }, 220) };
  });
  addEventListener('pointerup', (e) => {
    if (!press || e.pointerId !== press.id) return;
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    release();
    if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.3) step(dx < 0 ? 1 : -1);
  });
  addEventListener('pointercancel', release);
  addEventListener('blur', release);
  stage.addEventListener('contextmenu', (e) => { if (press) e.preventDefault(); });   // long press on phones

  return {
    show() {
      if (showing) return;
      showing = true; last = performance.now();
      load();
      raf = requestAnimationFrame((now) => { redraw(); tick(now); });
    },
    leave() { showing = false; cancelAnimationFrame(raf); release(); }
  };
}
