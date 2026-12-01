/**
 * WebGL renderer for the home slideshow (no library, one full-frame shader).
 * While a picture is held: a slow camera drift, one sweep of light over its gold, and small glints on its jewels.
 * Between pictures: 'silk' (folds drawn across), 'facets' (cut-diamond refraction) or 'dust' (gold dust on the wind).
 */
const MAX_SPARKLES = 5, MAX_WIDTH = 1200, MAX_PICTURE = 1536;
const KINDS = { fade: 0, silk: 1, facets: 2, dust: 3 };

const VERT = `attribute vec2 p; varying vec2 uv; void main(){ uv = vec2(p.x, -p.y) * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;

const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 uv;
uniform sampler2D A, B;
uniform int kind;            // 0 fade, 1 silk, 2 facets, 3 dust
uniform float P, time;       // transition progress, seconds
uniform float camA, camB;    // zoom
uniform vec2 sweep, origin;  // light sweep position for A and B; where the facets open from
uniform vec3 glintA[${MAX_SPARKLES}], glintB[${MAX_SPARKLES}];   // x, y, on

const vec3 GOLD = vec3(1., .78, .42);
const vec3 WARM = vec3(1., .93, .8);

float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash2(vec2 p){ return vec2(hash(p), hash(p + 41.7)); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p){ return noise(p) * .55 + noise(p * 2.1 + 7.3) * .28 + noise(p * 4.3 + 3.1) * .17; }
float bell(float t){ return 4. * t * (1. - t); }

const vec2 ANCHOR = vec2(.5, .2);   // zooms around the headline, so text near the edges is never cut off
vec2 view(vec2 p, float zoom){ return (p - ANCHOR) / zoom + ANCHOR; }
vec3 lit(vec3 c, vec2 p, float s){
  float d = (p.x + p.y * .45 - s) * 5.;
  float l = dot(c, vec3(.3, .59, .11));
  return c + (c * .7 + GOLD * .05) * (1. - .85 * smoothstep(.35, .85, l)) * exp(-d * d) * smoothstep(.04, .4, l);   // bright skin and cloth are left alone
}
vec3 texA(vec2 p){ return texture2D(A, clamp(view(p, camA), 0., 1.), -.6).rgb; }
vec3 texB(vec2 p){ return texture2D(B, clamp(view(p, camB), 0., 1.), -.6).rgb; }
vec3 picA(vec2 p){ return lit(texA(p), p, sweep.x); }
vec3 picB(vec2 p){ return lit(texB(p), p, sweep.y); }

float glint(vec2 p, vec3 g, float i){
  float pulse = pow(max(0., sin(time * 1.25 + i * 1.9)), 14.) * g.z;
  if (pulse < .01) return 0.;
  vec2 d = (p - g.xy) * vec2(1., 4. / 3.);
  float a = pulse * .35, c = cos(a), s = sin(a);
  d = abs(mat2(c, -s, s, c) * d) / (.5 + .5 * pulse);
  float rays = exp(-d.x * 420. - d.y * 34.) + exp(-d.y * 420. - d.x * 34.);
  return (rays + exp(-dot(d, d) * 9000.) + .16 * exp(-dot(d, d) * 700.)) * pulse;
}

// Folds of silk drawn diagonally across: both pictures bend with the cloth, light runs along each crest.
vec3 silk(){
  vec2 dir = normalize(vec2(.85, .52));
  float warp = fbm(uv * vec2(1.7, 2.3) + P * .35) - .5;
  float d = dot(uv, dir) / 1.37 + warp * .34;
  float m = smoothstep(0., 1., (mix(-.12, 1.7, P) - d) / .5);
  float b = bell(m);
  float phase = d * 34. + warp * 9. - P * 7.;
  vec2 bend = dir * cos(phase) * .022 * b;
  vec3 c = mix(picA(uv - dir * m * .11 + bend), picB(uv + dir * (1. - m) * .11 + bend), smoothstep(.3, .7, m));
  float crest = .5 + .5 * sin(phase);
  c *= 1. - b * .5 * (1. - crest);
  return c + (GOLD * .3 * pow(crest, 5.) + WARM * .22 * pow(crest, 26.)) * b;
}

// A cut diamond opening outwards from the jewel: each facet tilts, splits the light and settles on the new picture.
vec3 facets(){
  vec2 g = uv * vec2(6., 8.), cell = floor(g), f = fract(g), id = vec2(0.), site = vec2(0.);
  float f1 = 9., f2 = 9.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y)), s = o + .12 + .76 * hash2(cell + o), r = s - f;
    float d = dot(r, r);
    if (d < f1) { f2 = f1; f1 = d; id = cell + o; site = (cell + s) / vec2(6., 8.); } else if (d < f2) f2 = d;
  }
  float edge = sqrt(f2) - sqrt(f1);
  float delay = min(1., length((site - origin) * vec2(1., 4. / 3.)) * .85 + hash(id + 5.) * .1);
  float t = clamp((P * 1.5 - delay) / .5, 0., 1.);
  t = t * t * (3. - 2. * t);
  float b = bell(t), ang = hash(id) * 6.2832;
  vec2 n = vec2(cos(ang), sin(ang));
  vec2 q = site + (uv - site) * (1. - .28 * b);
  vec3 shift = vec3(.052, .056, .0605) * b;   // a trace of colour split, like fire in a diamond
  vec3 a0 = vec3(texA(q + n * shift.r).r, texA(q + n * shift.g).g, texA(q + n * shift.b).b);
  vec3 b0 = vec3(texB(q - n * shift.r).r, texB(q - n * shift.g).g, texB(q - n * shift.b).b);
  vec3 c = mix(a0, b0, smoothstep(.35, .65, t));
  float spin = P * 7. + 1.;
  float flash = pow(max(0., dot(n, vec2(cos(spin), sin(spin)))), 7.);
  c *= 1. + b * .35 * dot(n, normalize(vec2(-.6, -.8)));
  c += b * flash * mix(GOLD, WARM, hash(id + 9.)) * (.2 + .25 * smoothstep(0., .6, edge));
  return c + b * WARM * (.5 * (1. - smoothstep(0., .035, edge)) + .12 * (1. - smoothstep(0., .16, edge)));
}

float grains(vec2 p, float size, float b){
  vec2 g = p * vec2(size, size * 4. / 3.), id = floor(g);
  vec2 d = fract(g) - .25 - .5 * hash2(id);
  float r = hash(id + 3.), rad = (.07 + .2 * r) * b;
  return (1. - smoothstep(rad * .4, rad + .02, length(d))) * step(.45, r) * (.45 + .55 * sin(time * 9. + r * 50.));
}
// The picture breaks into gold dust that a breeze carries off, uncovering the next one.
vec3 dust(){
  float th = fbm(uv * vec2(2.6, 3.4)) * .75 + uv.x * .4 - uv.y * .12;
  float t = clamp((mix(.02, 1.6, P) - th) / .42, 0., 1.);
  float b = bell(t), r = hash(floor(uv * vec2(420., 560.)));
  float m = smoothstep(r * .6, r * .6 + .4, t);
  vec2 wind = vec2(.1, -.035) * t + (vec2(noise(uv * 9. + P * 2.), noise(uv * 9. + 20. - P * 2.)) - .5) * .05 * b;
  vec3 c = mix(picA(uv - wind * (.5 + r * .5)) * (1. - .35 * t), picB(uv), m);
  vec2 flow = uv - wind * 1.6 - vec2(P * .16, -P * .05);
  float fine = grains(flow, 130., b), big = grains(flow * 1.03 + .37, 62., b) * .8;
  c += GOLD * .2 * b * b * b;
  return c + mix(GOLD, WARM, r * .5) * max(0., fine + big) * b * 1.15;
}

void main(){
  vec3 c;
  if (P <= 0.) c = picA(uv);
  else if (kind == 1) c = silk();
  else if (kind == 2) c = facets();
  else if (kind == 3) c = dust();
  else c = mix(picA(uv), picB(uv), P);
  float ga = 0., gb = 0.;
  vec2 pa = view(uv, camA), pb = view(uv, camB);
  for (int i = 0; i < ${MAX_SPARKLES}; i++) {
    if (P < .3) ga += glint(pa, glintA[i], float(i));
    if (P > .7) gb += glint(pb, glintB[i], float(i));
  }
  c += WARM * (ga * (1. - smoothstep(0., .3, P)) + gb * smoothstep(.7, 1., P));
  gl_FragColor = vec4(c, 1.);
}`;

const UNIFORMS = ['A', 'B', 'kind', 'P', 'time', 'camA', 'camB', 'sweep', 'origin', 'glintA', 'glintB'];

/**
 * The picture as a 3:4 texture. Other shapes are trimmed around the centre, like `object-fit: cover` on the <img>
 * underneath, and very large pictures are made smaller, because phones can't use them as textures.
 */
function fit(img) {
  const w = img.naturalWidth, h = img.naturalHeight, cw = Math.min(w, h * 0.75), ch = cw / 0.75;
  if (w <= MAX_PICTURE && Math.abs(w - cw) < 1 && Math.abs(h - ch) < 1) return img;
  const c = document.createElement('canvas');
  c.width = Math.min(MAX_PICTURE, Math.round(cw)); c.height = Math.round(c.width / 0.75);
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, c.width, c.height);
  return c;
}

/** Returns null when WebGL is unavailable. Throws if the shader doesn't compile. */
export function createRenderer(canvas, slides) {
  const opts = { alpha: false, antialias: false, depth: false, stencil: false };
  const gl2 = canvas.getContext('webgl2', opts), gl = gl2 || canvas.getContext('webgl', opts);
  if (!gl) return null;

  const shader = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s;
  };
  const prog = gl.createProgram();
  const vs = shader(gl.VERTEX_SHADER, VERT), fs = shader(gl.FRAGMENT_SHADER, FRAG);
  gl.attachShader(prog, vs); gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Slideshow shader: ${gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(prog)}`);
  gl.useProgram(prog);
  const u = {};
  UNIFORMS.forEach((name) => { u[name] = gl.getUniformLocation(prog, name); });
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1i(u.A, 0); gl.uniform1i(u.B, 1);

  const textures = [];
  const glints = slides.map((s) => {
    const a = new Float32Array(MAX_SPARKLES * 3);
    (s.sparkles || []).slice(0, MAX_SPARKLES).forEach(([x, y], i) => a.set([x, y, 1], i * 3));
    return a;
  });
  const origins = slides.map((s) => (s.sparkles && s.sparkles[0]) || [0.5, 0.5]);
  const bind = (unit, i) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, textures[i]); };

  return {
    has: (i) => !!textures[i],
    upload(i, img) {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fit(img));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      // WebGL 1 can't mipmap pictures whose sides aren't powers of two.
      if (gl2) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl2 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      textures[i] = t;
    },
    resize() {
      const cw = canvas.clientWidth, w = Math.min(MAX_WIDTH, Math.round(cw * Math.min(devicePixelRatio || 1, 2)));
      const h = Math.round((w * canvas.clientHeight) / (cw || 1));
      if (w && h && (canvas.width !== w || canvas.height !== h)) { canvas.width = w; canvas.height = h; }
    },
    /** a, b: { i, zoom, sweep } of the current and arriving pictures. p: transition progress, 0 when held. */
    draw({ a, b, p, enter, time }) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      bind(0, a.i); bind(1, b.i);
      gl.uniform1i(u.kind, KINDS[enter] || 0);
      gl.uniform1f(u.P, p); gl.uniform1f(u.time, time);
      gl.uniform1f(u.camA, a.zoom); gl.uniform1f(u.camB, b.zoom);
      gl.uniform2f(u.sweep, a.sweep, b.sweep);
      gl.uniform2f(u.origin, origins[b.i][0], origins[b.i][1]);
      gl.uniform3fv(u.glintA, glints[a.i]); gl.uniform3fv(u.glintB, glints[b.i]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  };
}
