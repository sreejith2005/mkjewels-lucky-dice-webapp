import { defineConfig, loadEnv } from 'vite';
import { basename, resolve } from 'node:path';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

const root = import.meta.dirname;

/**
 * Build-time guard: every inline <script> in the built HTML must have its sha256 listed in the
 * Content-Security-Policy in vercel.json, otherwise the browser would silently block it in production.
 */
function cspInlineScriptGuard() {
  return {
    name: 'mk-csp-inline-script-guard',
    apply: 'build',
    enforce: 'post',   // runs after Vite adds the HTML to the bundle; before that there is nothing to check
    generateBundle(_opts, bundle) {
      const vercel = JSON.parse(readFileSync(resolve(root, 'vercel.json'), 'utf8'));
      const csp = vercel.headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy')?.value || '';
      for (const file of Object.values(bundle)) {
        if (!file.fileName.endsWith('.html')) continue;
        const html = String(file.source);
        for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
          if (!m[1].trim()) continue;
          const script = m[1].replace(/\r\n/g, '\n');   // browsers do this before hashing; Git on Windows may save CRLF
          const hash = `'sha256-${createHash('sha256').update(script).digest('base64')}'`;
          if (!csp.includes(hash)) this.error(`Inline script in ${file.fileName} is not allowed by the CSP in vercel.json. Add ${hash} to script-src.`);
        }
      }
    }
  };
}

/**
 * `virtual:posters` gives the home slideshow its pictures by name: { 2: '/brand/2.png' } for public/brand/2.<any image type>.
 * So a poster can be replaced by a file of another type. A build fails if a poster in slideshow.config.js is missing
 * or there are two with the same name (it can't tell which is right). `npm run dev` uses the newest and reloads the page.
 */
function posters() {
  const id = 'virtual:posters', dir = resolve(root, 'public/brand');
  const isPoster = /^(\d+)\.(jpe?g|png|webp|avif)$/i;
  let building = false;
  return {
    name: 'mk-posters',
    configResolved(config) { building = config.command === 'build'; },
    resolveId(source) { return source === id ? '\0' + id : null; },
    load(source) {
      if (source !== '\0' + id) return null;
      const found = {};
      for (const file of readdirSync(dir)) {
        const m = isPoster.exec(file);
        if (m) (found[m[1]] ||= []).push(file);
      }
      const config = readFileSync(resolve(root, 'src/slideshow.config.js'), 'utf8');
      for (const [, name] of config.matchAll(/POSTERS\[(\d+)\]/g)) {
        const files = found[name] || [];
        if (building && !files.length) this.error(`Poster ${name} is missing. Add public/brand/${name}.jpg (or .jpeg, .png, .webp, .avif).`);
        if (building && files.length > 1) this.error(`Poster ${name} has more than one file in public/brand: ${files.join(', ')}. Keep only the right one.`);
      }
      const newest = (files) => files.sort((a, b) => statSync(resolve(dir, b)).mtimeMs - statSync(resolve(dir, a)).mtimeMs)[0];
      return `export default ${JSON.stringify(Object.fromEntries(Object.entries(found).map(([name, files]) => [name, `/brand/${newest(files)}`])))}`;
    },
    configureServer(server) {
      server.watcher.on('all', (event, path) => {
        if (!isPoster.test(basename(path)) || resolve(path, '..') !== dir) return;
        const mod = server.moduleGraph.getModuleById('\0' + id);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: 'full-reload' });
      });
    }
  };
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, root, ''), ...process.env };
  // Production on Vercel must talk to the real Apps Script backend, never ship in preview (localStorage) mode.
  if (env.VERCEL_ENV === 'production' && !String(env.VITE_API_URL || '').trim()) {
    throw new Error('VITE_API_URL is empty for a production build. Set it in Vercel → Settings → Environment Variables (Production), then redeploy.');
  }
  return {
    plugins: [cspInlineScriptGuard(), posters()],
    build: {
      target: 'es2020',
      chunkSizeWarningLimit: 900,
      rollupOptions: {
        input: { main: resolve(root, 'index.html'), staff: resolve(root, 'staff.html') },
        output: { manualChunks: { three: ['three'], physics: ['cannon-es'] } }
      }
    },
    server: { host: true }
  };
});
