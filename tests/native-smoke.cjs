const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const buildDir = path.join(root, 'build');
fs.mkdirSync(buildDir, { recursive: true });

function loadPlaywright() {
  if (process.env.PLAYWRIGHT_PATH) return require(process.env.PLAYWRIGHT_PATH);
  try {
    return require('playwright');
  } catch {
    return require('playwright-core');
  }
}

const { chromium } = loadPlaywright();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const marker = 'METRO_FARE_MYGO_NATIVE_' + Date.now();
  const hits = [];
  let hitResolve;
  const hit = new Promise(resolve => { hitResolve = resolve; });
  const server = http.createServer((req, res) => {
    if (req.url === '/' + marker) {
      hits.push({ path: req.url, userAgent: req.headers['user-agent'] || '' });
      hitResolve(true);
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>MyGo external link verified</title><p>External link test completed.</p>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const testUrl = 'http://127.0.0.1:' + server.address().port + '/' + marker;

  const host = spawn(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'native-host.ps1')],
    { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
  );
  let log = '';
  let browser;
  host.stdout.on('data', chunk => { log += chunk.toString(); });
  host.stderr.on('data', chunk => { log += chunk.toString(); });

  const checks = [];
  const check = (name, ok, detail) => {
    if (!ok) {
      throw new Error(name + (detail !== undefined ? ': ' + JSON.stringify(detail) : ''));
    }
    checks.push(name);
  };

  try {
    let targets;
    for (let i = 0; i < 120; i++) {
      if (host.exitCode !== null) throw new Error('Native host exited early: ' + log);
      try {
        const res = await fetch('http://127.0.0.1:47942/json/list', { signal: AbortSignal.timeout(1000) });
        targets = await res.json();
        if (targets.some(t => t.type === 'page')) break;
      } catch {
        // retry until WebView2 CDP endpoint is ready
      }
      await delay(250);
    }
    if (!targets || !targets.some(t => t.type === 'page')) {
      throw new Error('Native WebView2 CDP did not become ready: ' + log);
    }

    browser = await chromium.connectOverCDP('http://127.0.0.1:47942');
    const context = browser.contexts()[0];
    const page = context.pages().find(p => /mygo\.localhost|mygo:\/\/localhost|localhost/.test(p.url())) || context.pages()[0];
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));

    await page.waitForFunction(() => document.querySelector('#fare-rows')?.children.length === 46, {}, { timeout: 20000 });
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#fare-rows')?.children.length === 46, {}, { timeout: 20000 });

    const initial = await page.evaluate(async () => {
      const hasMygoCall = typeof window.mygo?.call === 'function';
      const info = hasMygoCall ? await window.mygo.call('AppService.Info') : null;
      return {
        url: location.href,
        origin: location.origin,
        title: document.title,
        rows: document.querySelector('#fare-rows').children.length,
        hasMygoCall,
        info,
      };
    });

    check('origin 为 mygo.localhost 或 localhost', /mygo\.localhost|localhost/.test(initial.url), initial.url);
    check('window.mygo.call 可用', initial.hasMygoCall === true, initial);
    check('AppService.Info 返回 runtime=mygo 与当前版本号',
      initial.info && initial.info.runtime === 'mygo' && initial.info.version === pkg.version, initial.info);
    check('矩阵默认渲染 46 座城市', initial.rows === 46, initial.rows);

    const km = page.getByRole('textbox', { name: '乘车里程（公里）', exact: true });
    const getRows = () => page.locator('#fare-rows tr').evaluateAll(rows =>
      rows.map(r => [...r.cells].slice(0, 3).map(c => c.textContent.trim()))
    );

    // 1. Matrix view checks
    check('矩阵表头包含 2–10 元及规则要点',
      (await page.locator('#fare-table thead').innerText()).includes('2 元')
      && (await page.locator('#fare-table thead').innerText()).includes('10 元')
      && (await page.locator('#fare-table thead').innerText()).includes('规则要点'));
    check('矩阵包含上海与上海·旧及站数计价',
      (await page.locator('#fare-rows').innerText()).includes('上海·旧')
      && (await page.locator('#fare-rows').innerText()).includes('站数计价'));
    await page.locator('[data-matrix-sort="max"]').click();
    check('矩阵表头最高票价排序生效', await page.locator('#fare-table thead th.matrix-max-col').getAttribute('aria-sort') === 'descending');
    await page.locator('[data-matrix-sort="max"]').click();
    await page.locator('[data-matrix-sort="max"]').click();

    // 2. Theme toggle (View Transitions applies DOM mutation on the next frame)
    check('默认暗色主题', await page.locator('html').getAttribute('data-theme') === 'dark');
    await page.locator('[data-theme-option="light"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light', {}, { timeout: 2000 });
    check('切换到亮色主题', await page.locator('html').getAttribute('data-theme') === 'light');
    await page.locator('[data-theme-option="dark"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', {}, { timeout: 2000 });
    check('切回暗色主题', await page.locator('html').getAttribute('data-theme') === 'dark');

    // 3. City groups (save / load / rename / delete)
    await page.getByRole('radio', { name: '多城对比', exact: true }).check();
    await page.locator('#clear-selection').click();
    await page.getByRole('checkbox', { name: '北京', exact: true }).check();
    await page.getByRole('checkbox', { name: '上海', exact: true }).check();
    await page.locator('#group-name').fill('原生验收组');
    await page.locator('#group-save').click();
    check('保存城市组成功', (await page.locator('#group-list').innerText()).includes('原生验收组') && await page.locator('#group-count').innerText() === '1 组');
    await page.locator('#clear-selection').click();
    await page.locator('[data-group-action="load"]').first().click();
    check('载入城市组恢复 2 城', await page.locator('#city-list input:checked').count() === 2);
    page.once('dialog', dlg => dlg.accept('重命名验收组'));
    await page.locator('[data-group-action="rename"]').first().click();
    check('重命名城市组成功', (await page.locator('#group-list').innerText()).includes('重命名验收组'));
    page.once('dialog', dlg => dlg.accept());
    await page.locator('[data-group-action="delete"]').first().click();
    check('删除城市组恢复为 0 组', await page.locator('#group-count').innerText() === '0 组');
    await page.locator('#clear-selection').click();

    // 4. Chart + crosshair hover + legend highlight (matrix mode)
    await page.locator('[data-view-mode="chart"]').click();
    check('矩阵折线图渲染曲线与图例',
      await page.locator('#chart-view').isVisible()
      && await page.locator('#chart-view .chart-svg polyline').count() > 0
      && await page.locator('#chart-view .chart-legend-item').count() > 0);
    const hoverBox = await page.locator('#chart-view .chart-hitbox').boundingBox();
    const tipX = async () => {
      const txt = await page.locator('#chart-view .chart-tooltip').innerText();
      const match = txt.match(/=\s*([\d.]+)/);
      return match ? Number(match[1]) : NaN;
    };
    await page.mouse.move(hoverBox.x + 2, hoverBox.y + hoverBox.height / 2);
    const xLeft = await tipX();
    await page.mouse.move(hoverBox.x + hoverBox.width - 2, hoverBox.y + hoverBox.height / 2);
    const xRight = await tipX();
    check('折线图 X 轴吸附随鼠标变化', Number.isFinite(xLeft) && xLeft < xRight && xRight === 10, { xLeft, xRight });
    await page.mouse.move(hoverBox.x + hoverBox.width / 2, hoverBox.y + hoverBox.height / 2);
    const tipText = await page.locator('#chart-view .chart-tooltip').innerText();
    check('折线图悬停显示十字光标、坐标与图例高亮',
      await page.locator('#chart-view #chart-crosshair').getAttribute('visibility') === 'visible'
      && await page.locator('#chart-view #chart-crosshair-y').getAttribute('visibility') === 'visible'
      && await page.locator('#chart-view .chart-tooltip').isVisible()
      && tipText.includes('悬停：')
      && /[（(]\s*[\d.]+\s*,\s*[\d.]+\s*[）)]/.test(tipText)
      && await page.locator('#chart-view .chart-svg .chart-line-active').count() === 1
      && await page.locator('#chart-view .chart-legend-active').count() === 1,
      tipText);
    await page.mouse.move(0, 0);
    check('移出折线图隐藏十字光标与高亮',
      await page.locator('#chart-view #chart-crosshair').getAttribute('visibility') === 'hidden'
      && await page.locator('#chart-view #chart-crosshair-y').getAttribute('visibility') === 'hidden'
      && await page.locator('#chart-view .chart-svg .chart-line-active').count() === 0
      && await page.locator('#chart-view .chart-legend-active').count() === 0);
    await page.locator('[data-view-mode="table"]').click();

    // 5. Single & compare queries
    await page.getByRole('radio', { name: '单城查询', exact: true }).check();
    await page.getByRole('radio', { name: '上海', exact: true }).check();
    await km.fill('16');
    check('单城上海 16 公里 = 6 元', (await page.locator('#fare-rows .fare-number').innerText()) === '6');
    await km.fill('16.01');
    check('单城上海 16.01 公里 = 7 元', (await page.locator('#fare-rows .fare-number').innerText()) === '7');
    await page.getByRole('radio', { name: '多城对比', exact: true }).check();
    await page.locator('#clear-selection').click();
    await km.fill('76.01');
    for (const name of ['北京', '南京', '沈阳']) {
      await page.getByRole('checkbox', { name, exact: true }).check();
    }
    const compareRows = await getRows();
    check('三城对比排序与价差正确',
      JSON.stringify(compareRows) === JSON.stringify([['沈阳', '7', '0'], ['北京', '9', '2'], ['南京', '11', '4']]),
      compareRows);

    // 6. CSV export verification (capture Blob payload + filename in WebView2)
    await page.evaluate(() => {
      window.__qaExport = null;
      const origCreate = URL.createObjectURL.bind(URL);
      const origClick = HTMLAnchorElement.prototype.click;
      URL.createObjectURL = obj => {
        if (obj instanceof Blob) {
          obj.text().then(text => { window.__qaExport = { ...(window.__qaExport || {}), text, type: obj.type }; });
        }
        return origCreate(obj);
      };
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) {
          window.__qaExport = { ...(window.__qaExport || {}), filename: this.download };
          return;
        }
        return origClick.apply(this, arguments);
      };
    });
    await page.locator('#export-csv').click();
    await page.waitForFunction(() => window.__qaExport?.filename && window.__qaExport?.text, {}, { timeout: 5000 });
    const exported = await page.evaluate(() => window.__qaExport);
    const hasBomOrData = exported.text.includes('沈阳') && exported.text.includes('北京') && exported.text.includes('南京');
    check('CSV 导出文件名与内容正确',
      exported.filename === '里程票价对比-76.01公里.csv' && hasBomOrData,
      { filename: exported.filename, len: exported.text.length, head: exported.text.slice(0, 40) });

    // 7. Sources modal
    await page.getByRole('button', { name: '数据来源', exact: true }).click();
    await page.locator('#source-search').fill('南京');
    check('来源视图筛选南京为 1 行', await page.locator('#source-rows tr').count() === 1);
    await page.locator('#source-rows button').click();
    check('来源详情弹窗包含规则生效且无超链接',
      (await page.locator('#dialog-body').innerText()).includes('规则生效')
      && await page.locator('#dialog-body a').count() === 0);
    await page.getByRole('button', { name: '关闭来源详情', exact: true }).click();
    await page.getByRole('button', { name: '票价查询', exact: true }).click();

    // 8. AppService.OpenExternal security checks
    const openValid = await page.evaluate(async url => {
      try {
        await window.mygo.call('AppService.OpenExternal', url);
        return { ok: true, href: location.href };
      } catch (err) {
        return { ok: false, error: String(err), href: location.href };
      }
    }, testUrl);
    check('AppService.OpenExternal 允许本地 http URL 且不跳转主窗口',
      openValid.ok === true && openValid.href === initial.url, openValid);
    const systemBrowserHit = await Promise.race([hit, delay(8000).then(() => false)]);

    const openBad = await page.evaluate(async () => {
      try {
        await window.mygo.call('AppService.OpenExternal', 'javascript:alert(1)');
        return { ok: true, error: null };
      } catch (err) {
        return { ok: false, error: String(err) };
      }
    });
    check('AppService.OpenExternal 拒绝 javascript:alert(1)',
      openBad.ok === false && /scheme|unsupported|http/i.test(openBad.error || ''), openBad);

    check('零 JS pageerror', errors.length === 0, errors);

    const result = {
      entry: 'compiled MyGo Windows EXE via WebView2 CDP',
      initial,
      passed: checks.length,
      checks,
      exportCheck: { filename: exported.filename, size: exported.text.length },
      openExternal: {
        validResult: openValid,
        systemBrowserHit,
        hits,
        invalidResult: openBad,
      },
      javaScriptErrors: errors,
      host: log.trim(),
    };
    const reportPath = path.join(buildDir, 'qa-native-results.json');
    fs.writeFileSync(reportPath, JSON.stringify(result, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify(result, null, 2));
  } finally {
    if (browser) await browser.close();
    host.stdin.end('\n');
    if (host.exitCode === null) {
      await Promise.race([new Promise(resolve => host.once('exit', resolve)), delay(10000)]);
    }
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
