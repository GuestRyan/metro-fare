import { createServer } from 'node:http';
import { mkdirSync, readFileSync, watch, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { validateCity } = require('../src/fare-engine.cjs');
const read = file => readFileSync(path.join(root, file), 'utf8');

function buildHtml() {
  const data = JSON.parse(read('src/fares.json'));
  data.cities.forEach(validateCity);
  if (new Set(data.cities.map(city => city.id)).size !== data.cities.length) throw new Error('城市编号重复');
  const replacements = {
    __STYLES__: read('src/styles.css'),
    __DATA__: 'const FARE_DATA = ' + JSON.stringify(data).replace(/</g, '\\u003c') + ';',
    __ENGINE__: read('src/fare-engine.cjs'),
    __APP__: read('src/app.js'),
  };
  // 用回调替换，源码里即使有 $& 等字符，也不会被当成替换语法。
  return read('src/index.html').replace(/__(?:STYLES|DATA|ENGINE|APP)__/g, token => replacements[token]);
}

const buildOut = path.join(root, 'build/web');
const releaseOut = path.join(root, 'release');
let currentHtml = buildHtml();
mkdirSync(buildOut, { recursive: true });
mkdirSync(releaseOut, { recursive: true });
writeFileSync(path.join(buildOut, 'index.html'), currentHtml);
if (!process.argv.includes('--serve')) {
  writeFileSync(path.join(releaseOut, 'index.html'), currentHtml);
  console.log('已生成离线网页：release/index.html');
} else {
  const port = Number(process.env.PORT || 4173);
  const sseClients = new Set();
  const reloadScript = `<script>(() => {
    const es = new EventSource('/__dev-reload');
    es.onmessage = event => { if (event.data === 'reload') location.reload(); };
    window.addEventListener('beforeunload', () => es.close());
  })();</script>`;
  const injectReload = html => html.includes('</body>') ? html.replace('</body>', reloadScript + '\n</body>') : html + reloadScript;

  let timer = null;
  watch(path.join(root, 'src'), () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        currentHtml = buildHtml();
        writeFileSync(path.join(buildOut, 'index.html'), currentHtml);
        for (const client of sseClients) client.write('data: reload\n\n');
        console.log('[' + new Date().toLocaleTimeString() + '] src/ 已更新，已推送刷新');
      } catch (error) {
        console.error('热重建失败：' + (error instanceof Error ? error.message : String(error)));
      }
    }, 80);
  });

  const server = createServer((request, response) => {
    const pathname = request.url?.split('?')[0];
    if (pathname === '/__dev-reload') {
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      response.write(':\n\n');
      sseClients.add(response);
      request.on('close', () => sseClients.delete(response));
      return;
    }
    if (!['/', '/index.html'].includes(pathname)) {
      response.writeHead(404); response.end('Not found'); return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(injectReload(currentHtml));
  });
  server.listen(port, '127.0.0.1', () => console.log('开发热重载界面：http://127.0.0.1:' + port));
}
