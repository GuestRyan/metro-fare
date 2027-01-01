(() => {
  'use strict';
  const { parseDistance, calculate, compare, interval, toCsv } = FareEngine;
  const $ = selector => document.querySelector(selector);
  const SPECIAL_CITY_NAMES = new Set(['天津', '上海·旧']);
  const cities = [
    ...FARE_DATA.cities.filter(city => !SPECIAL_CITY_NAMES.has(city.name)),
    ...FARE_DATA.cities.filter(city => city.name === '上海·旧'),
    ...FARE_DATA.cities.filter(city => city.name === '天津'),
  ];
  const byId = new Map(cities.map(city => [city.id, city]));
  const state = {
    selected: new Set(), mode: 'multiple', distance: '', sort: 'fare', sortDir: 'asc',
    matrixSort: { key: null, dir: null }, detail: null,
    matrixMin: 2, matrixMax: 10, matrixStep: 1, viewMode: 'table', theme: 'dark', allowOverflow: false,
    kmScaleMode: 'proportional', kmStep: 10, maxSeries: 10, dynamicColors: false, cityListExpanded: false,
  };
  const WAVE_DELAYS = [0, 50, 90, 120, 140];
  let lastInputWasKeyboard = false;
  window.addEventListener('keydown', event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (['Tab', 'Enter', ' ', 'Escape', 'Home', 'End'].includes(event.key) || event.key.startsWith('Arrow')) {
      lastInputWasKeyboard = true;
    }
  }, { capture: true, passive: true });
  window.addEventListener('pointerdown', () => { lastInputWasKeyboard = false; }, { capture: true, passive: true });
  const MOTION_KEY = 'metro-fare.motion';
  function loadSavedMotion() {
    try {
      const saved = localStorage.getItem(MOTION_KEY);
      return saved === 'full' || saved === 'subtle' || saved === 'off' ? saved : 'full';
    } catch (error) {
      return 'full';
    }
  }
  document.documentElement.dataset.motion = loadSavedMotion();
  function isReducedMotion() {
    return (document.documentElement.dataset.motion || 'full') === 'off';
  }
  function isSubtleMotion() {
    return document.documentElement.dataset.motion === 'subtle';
  }
  let rows = [];

  function escapeHtml(value) {
    const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(value ?? '').replace(/[&<>"']/g, char => entities[char]);
  }

  const MATRIX_MIN = 1, MATRIX_MAX = 100, MATRIX_STEP_MAX = 100;
  function matrixFares() {
    const list = [];
    for (let fare = state.matrixMin; fare <= state.matrixMax; fare += state.matrixStep) list.push(fare);
    return list;
  }

  function matrixMaxFare(city) {
    if (city.capFare != null) return city.capFare;
    if (Number.isFinite(city.original?.networkMaxFare) && city.original.networkMaxFare > 0) {
      return city.original.networkMaxFare;
    }
    const tiers = city.tiers || [];
    return tiers.length ? tiers[tiers.length - 1].fare : null;
  }

  function matrixKm(city, fare) {
    if (city.pricing === 'stations') return null;
    const max = matrixMaxFare(city);
    if (!state.allowOverflow && max != null && fare > max) return null;
    let last = null;
    for (const tier of city.tiers || []) {
      if (fare === tier.fare) return { km: tier.upTo };
      if (fare < tier.fare) break;
      last = tier;
    }
    if (last && fare > last.fare && city.stepKm) {
      return { km: last.upTo + (fare - last.fare) * city.stepKm };
    }
    return null;
  }

  function matrixCell(city, fare) {
    const value = matrixKm(city, fare);
    if (!value) return '<span class="matrix-na">–</span>';
    const next = matrixKm(city, fare + state.matrixStep);
    const max = matrixMaxFare(city);
    let extra = '';
    if (city.capFare === fare) extra = '<span class="matrix-sub matrix-cap">封顶</span>';
    else if (!state.allowOverflow && max === fare) extra = '<span class="matrix-sub matrix-cap">最高</span>';
    else if (next && next.km > value.km && (max == null || fare < max)) {
      extra = '<span class="matrix-sub matrix-inc">+' + (next.km - value.km) + '</span>';
    }
    return '<span class="matrix-cell-grid"><span class="matrix-km">' + value.km + '</span><span class="matrix-meta"><span class="matrix-unit">km</span>' + extra + '</span></span>';
  }

  const SORT_CHEVRON_SVG = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5L6 4.5L9 7.5"/></svg>';
  const SORT_IDLE_SVG = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 4.5L6 2L8.5 4.5M3.5 7.5L6 10L8.5 7.5"/></svg>';

  function sortIcon(dir) {
    return dir === 'asc' || dir === 'desc' ? SORT_CHEVRON_SVG : SORT_IDLE_SVG;
  }

  function ariaSortAttr(dir) {
    return dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none';
  }

  function matrixSortButton(key, label) {
    const active = state.matrixSort.key === key;
    const dir = active ? state.matrixSort.dir : null;
    return '<button type="button" class="th-sort' + (active ? ' is-sorted' : '') + '" data-matrix-sort="' + key + '">'
      + '<span>' + label + '</span>'
      + '<span class="sort-icon" data-dir="' + (dir || 'none') + '" aria-hidden="true">' + sortIcon(dir) + '</span>'
      + '</button>';
  }

  function matrixHeader() {
    const cityDir = state.matrixSort.key === 'city' ? state.matrixSort.dir : null;
    const maxDir = state.matrixSort.key === 'max' ? state.matrixSort.dir : null;
    return '<tr><th class="matrix-city" aria-sort="' + ariaSortAttr(cityDir) + '">' + matrixSortButton('city', '城市') + '</th>'
      + matrixFares().map(fare => {
        const key = 'fare:' + fare;
        const dir = state.matrixSort.key === key ? state.matrixSort.dir : null;
        return '<th aria-sort="' + ariaSortAttr(dir) + '">' + matrixSortButton(key, fare + '元') + '</th>';
      }).join('')
      + '<th class="matrix-max-col" aria-sort="' + ariaSortAttr(maxDir) + '">' + matrixSortButton('max', '最高') + '</th></tr>';
  }

  function sortMatrixCities(list) {
    const { key, dir } = state.matrixSort;
    if (!key || !dir) return list;
    const copy = [...list];
    const mult = dir === 'asc' ? 1 : -1;
    if (key === 'city') {
      return copy.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') * mult);
    }
    const getValue = city => {
      if (city.pricing === 'stations') return null;
      if (key === 'max') return matrixMaxFare(city);
      if (key.startsWith('fare:')) {
        const val = matrixKm(city, Number(key.slice(5)));
        return val ? val.km : null;
      }
      return null;
    };
    return copy.sort((a, b) => {
      const av = getValue(a);
      const bv = getValue(b);
      if ((av == null) !== (bv == null)) return av == null ? 1 : -1;
      if (av != null && av !== bv) return (av - bv) * mult;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
  }

  function matrixRows() {
    const base = state.selected.size
      ? [...state.selected].map(id => byId.get(id)).filter(Boolean)
      : cities;
    const list = sortMatrixCities(base);
    return list.map(city => {
      const stationTag = city.pricing === 'stations' ? '<span class="matrix-tag">站数计价</span>' : '';
      const cells = matrixFares().map(fare => '<td>' + matrixCell(city, fare) + '</td>').join('');
      const max = matrixMaxFare(city);
      const maxText = max == null ? '–' : max + '<span class="matrix-unit">元</span>';
      return '<tr class="matrix-row" data-row-id="' + escapeHtml(city.id) + '"><td class="matrix-city"><button type="button" class="city-rule-btn" data-quick-rule="' + escapeHtml(city.id) + '">' + escapeHtml(city.name) + stationTag + '</button></td>'
        + cells + '<td class="matrix-max">' + maxText + '</td></tr>';
    }).join('') || '<tr><td colspan="' + (matrixFares().length + 2) + '">无匹配城市</td></tr>';
  }

  function fareSortButton(key, label) {
    const active = state.sort === key;
    const dir = active ? state.sortDir : null;
    return '<button type="button" class="th-sort' + (active ? ' is-sorted' : '') + '" data-fare-sort="' + key + '">'
      + '<span>' + label + '</span>'
      + '<span class="sort-icon" data-dir="' + (dir || 'none') + '" aria-hidden="true">' + sortIcon(dir) + '</span>'
      + '</button>';
  }

  function fareHeader() {
    const cityDir = state.sort === 'name' ? state.sortDir : null;
    const fareDir = state.sort === 'fare' ? state.sortDir : null;
    return '<tr><th scope="col" aria-sort="' + ariaSortAttr(cityDir) + '">' + fareSortButton('name', '城市') + '</th>'
      + '<th scope="col" aria-sort="' + ariaSortAttr(fareDir) + '">' + fareSortButton('fare', '票价（元）') + '</th>'
      + '<th scope="col" aria-sort="' + ariaSortAttr(fareDir) + '">' + fareSortButton('fare', '差价（元）') + '</th>'
      + '<th scope="col"><span class="sr-only">操作</span></th></tr>';
  }

  const CHART_COLORS = ['#245b91', '#c1443e', '#237a4b', '#8a5216', '#7a4bb5', '#0e7c86', '#b5651d', '#4b5563', '#d81b60', '#00897b'];
  const CHART_COLORS_DARK = ['#4d8dff', '#f2c744', '#3fb56b', '#e06c3a', '#a78bfa', '#22d3ee', '#fb7185', '#cbd5e1', '#ff7ab2', '#2dd4bf'];
  const MAX_CHART_SERIES = 10;
  function activeColors() {
    if (state.dynamicColors) {
      return Array.from({ length: MAX_CHART_SERIES }, (_, i) => {
        const hue = (i * 137.508 + 200) % 360;
        const sat = state.theme === 'dark' ? 80 : 68;
        const light = state.theme === 'dark' ? 62 : 42;
        return 'hsl(' + hue.toFixed(1) + ' ' + sat + '% ' + light + '%)';
      });
    }
    return state.theme === 'dark' ? CHART_COLORS_DARK : CHART_COLORS;
  }
  function chartSeriesLimit() {
    return Math.min(MAX_CHART_SERIES, activeColors().length);
  }
  function chartCities() {
    const list = state.selected.size
      ? [...state.selected].map(id => byId.get(id)).filter(Boolean)
      : cities;
    return { all: list, shown: list.slice(0, chartSeriesLimit()) };
  }

  function buildChartData(matrixMode) {
    const { all, shown } = chartCities();
    const skipped = all.length - shown.length;
    const stations = all.filter(city => city.pricing === 'stations').map(city => city.name);
    if (matrixMode) {
      const fares = matrixFares();
      const series = shown.filter(city => city.pricing !== 'stations').map((city, index) => ({
        id: city.id, name: city.name, color: activeColors()[index % activeColors().length],
        points: fares.map(fare => {
          const value = matrixKm(city, fare);
          return value ? { x: fare, y: value.km } : null;
        }).filter(Boolean),
      }));
      return { mode: 'matrix', xLabel: '票价', yLabel: '里程', series, skipped, stations, empty: !series.length, kmScaleMode: state.kmScaleMode, kmStep: state.kmStep };
    }
    const usable = shown.filter(city => city.pricing !== 'stations');
    const xs = new Set([0.01]);
    usable.forEach(city => (city.tiers || []).forEach(tier => {
      if (tier.upTo <= 500) xs.add(tier.upTo);
      if (tier.upTo < 500 && city.stepKm) xs.add(Math.min(500, tier.upTo + city.stepKm));
      if (city.capFare != null && tier.upTo < 500) xs.add(500);
    }));
    const xValues = [...xs].sort((a, b) => a - b);
    const series = usable.map((city, index) => ({
      id: city.id, name: city.name, color: activeColors()[index % activeColors().length],
      points: xValues.map(x => {
        const result = calculate(city, String(x), { capAtNetworkMax: !state.allowOverflow });
        return result.kind === 'fare' ? { x, y: result.fare } : null;
      }).filter(Boolean),
    }));
    return { mode: 'fare', xLabel: '里程', yLabel: '票价', series, skipped, stations, empty: !series.length, kmScaleMode: state.kmScaleMode, kmStep: state.kmStep };
  }

  const animTokens = new WeakMap();
  function replayClass(el, className) {
    if (!el || isReducedMotion() || lastInputWasKeyboard) return;
    const token = (animTokens.get(el) || 0) + 1;
    animTokens.set(el, token);
    el.classList.remove('is-entering-right', 'is-entering-left', className);
    void el.offsetWidth;
    el.classList.add(className);
    const onEnd = event => {
      if (event.target !== el) return;
      el.removeEventListener('animationend', onEnd);
      if (animTokens.get(el) === token) el.classList.remove(className);
    };
    el.addEventListener('animationend', onEnd);
  }

  function triggerFlash(el) {
    replayClass(el, 'is-sync-flash');
  }

  const HOLD_DELETE_MS = 850;
  function showToast(message, options = {}) {
    const host = $('#toast-host');
    if (!host) return () => {};
    const duration = Number.isFinite(options.duration) ? options.duration : 3000;
    const toast = document.createElement('div');
    toast.className = 'toast-item';
    const text = document.createElement('span');
    text.textContent = message;
    toast.appendChild(text);
    let timer = 0;
    const dismiss = () => {
      if (timer) clearTimeout(timer);
      toast.classList.remove('is-visible');
      if (isReducedMotion()) { toast.remove(); return; }
      setTimeout(() => toast.remove(), 160);
    };
    if (typeof options.undo === 'function') {
      const undo = document.createElement('button');
      undo.type = 'button';
      undo.className = 'toast-undo';
      undo.textContent = '撤销';
      undo.addEventListener('click', () => { options.undo(); dismiss(); });
      toast.appendChild(undo);
    }
    host.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('is-visible'));
    timer = setTimeout(dismiss, duration);
    return dismiss;
  }

  function attachHoldToDelete(button, onConfirm, label) {
    if (!button || button.dataset.holdBound === 'true') return;
    button.dataset.holdBound = 'true';
    let timer = 0;
    let armed = false;
    const cancel = (earlyRelease) => {
      if (timer) { clearTimeout(timer); timer = 0; }
      if (!armed) return;
      armed = false;
      button.classList.remove('is-holding');
      if (earlyRelease) showToast('长按以' + label, { duration: 1800 });
    };
    const start = () => {
      if (armed) return;
      armed = true;
      button.classList.add('is-holding');
      timer = setTimeout(() => {
        armed = false;
        button.classList.remove('is-holding');
        onConfirm();
      }, HOLD_DELETE_MS);
    };
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      event.preventDefault();
      start();
    });
    button.addEventListener('pointerup', () => cancel(true));
    button.addEventListener('pointercancel', () => cancel(false));
    button.addEventListener('pointerleave', () => cancel(false));
    button.addEventListener('keydown', event => {
      if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
        event.preventDefault();
        start();
      }
    });
    button.addEventListener('keyup', event => {
      if (event.key === ' ' || event.key === 'Enter') cancel(true);
    });
    button.addEventListener('blur', () => cancel(false));
  }

  function animateFareNumbers() {
    if (isReducedMotion()) return;
    const cells = $('#fare-rows')?.querySelectorAll('.fare-number');
    if (!cells?.length) return;
    for (const cell of cells) {
      const target = Number(cell.textContent);
      if (!Number.isFinite(target)) continue;
      const previous = Number(cell.dataset.fareValue);
      cell.dataset.fareValue = String(target);
      if (!Number.isFinite(previous) || previous === target) continue;
      const started = performance.now();
      const step = now => {
        const progress = Math.min(1, (now - started) / 220);
        const eased = 1 - Math.pow(1 - progress, 3);
        cell.textContent = String(Math.round(previous + (target - previous) * eased));
        if (progress < 1) requestAnimationFrame(step);
        else cell.textContent = String(target);
      };
      requestAnimationFrame(step);
    }
  }

  function applyRowWave(tbody) {
    if (!tbody || isReducedMotion() || lastInputWasKeyboard) return;
    const trs = tbody.querySelectorAll('tr');
    const limit = Math.min(trs.length, 16);
    for (let i = 0; i < limit; i++) {
      const tr = trs[i];
      tr.style.animationDelay = Math.min(i * 18, 220) + 'ms';
      tr.classList.add('row-enter');
      tr.addEventListener('animationend', () => {
        tr.classList.remove('row-enter');
        tr.style.animationDelay = '';
      }, { once: true });
    }
  }

  function runWithFlip(tbody, mutate) {
    if (!tbody || isReducedMotion() || lastInputWasKeyboard) {
      mutate();
      return;
    }
    const before = new Map();
    tbody.querySelectorAll('tr[data-row-id]').forEach(tr => {
      before.set(tr.dataset.rowId, tr.getBoundingClientRect().top);
    });
    mutate();
    const moved = [];
    tbody.querySelectorAll('tr[data-row-id]').forEach(tr => {
      const prevTop = before.get(tr.dataset.rowId);
      if (prevTop === undefined) return;
      const dy = prevTop - tr.getBoundingClientRect().top;
      if (Math.abs(dy) < 1) return;
      tr.classList.remove('is-flipping');
      tr.style.transform = 'translate3d(0, ' + dy.toFixed(1) + 'px, 0)';
      moved.push(tr);
    });
    if (!moved.length) return;
    void tbody.offsetHeight;
    requestAnimationFrame(() => {
      moved.forEach(tr => {
        tr.classList.add('is-flipping');
        tr.style.transform = 'translate3d(0, 0, 0)';
        const cleanup = () => {
          tr.classList.remove('is-flipping');
          tr.style.transform = '';
        };
        tr.addEventListener('transitionend', event => {
          if (event.propertyName === 'transform') cleanup();
        }, { once: true });
        setTimeout(cleanup, 400);
      });
    });
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  let CHART_W = 900;
  let CHART_H = 420;
  let CHART_BOX = { left: 72, right: 22, top: 26, bottom: 58 };
  let CHART_PLOT_W = CHART_W - CHART_BOX.left - CHART_BOX.right;
  let CHART_PLOT_H = CHART_H - CHART_BOX.top - CHART_BOX.bottom;
  function syncChartMetrics() {
    const mobile = window.innerWidth <= 720;
    CHART_W = mobile ? 360 : 900;
    CHART_H = mobile ? 340 : 420;
    CHART_BOX = mobile
      ? { left: 42, right: 14, top: 18, bottom: 38 }
      : { left: 72, right: 22, top: 26, bottom: 58 };
    CHART_PLOT_W = CHART_W - CHART_BOX.left - CHART_BOX.right;
    CHART_PLOT_H = CHART_H - CHART_BOX.top - CHART_BOX.bottom;
  }
  syncChartMetrics();

  function makeSvgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [key, val] of Object.entries(attrs)) {
        el.setAttribute(key, String(val));
      }
    }
    return el;
  }

  function cubicBezierY(t, p1x, p1y, p2x, p2y) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const cx = 3 * p1x;
    const bx = 3 * (p2x - p1x) - cx;
    const ax = 1 - cx - bx;
    const cy = 3 * p1y;
    const by = 3 * (p2y - p1y) - cy;
    const ay = 1 - cy - by;
    let u = t;
    for (let i = 0; i < 6; i++) {
      const xErr = ((ax * u + bx) * u + cx) * u - t;
      const dx = (3 * ax * u + 2 * bx) * u + cx;
      if (Math.abs(xErr) < 1e-6 || Math.abs(dx) < 1e-6) break;
      u = Math.max(0, Math.min(1, u - xErr / dx));
    }
    return ((ay * u + by) * u + cy) * u;
  }
  const easeFluid = t => cubicBezierY(t, 0.22, 1, 0.36, 1);

  function resamplePoints(pts, count) {
    if (!pts.length || count <= 0) return [];
    if (count === 1) return [{ x: pts[0].x, y: pts[0].y }];
    if (pts.length === 1) return Array.from({ length: count }, () => ({ x: pts[0].x, y: pts[0].y }));
    const cum = [0];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      cum.push(total);
    }
    if (total < 1e-6) return Array.from({ length: count }, () => ({ x: pts[0].x, y: pts[0].y }));
    const out = [];
    let seg = 0;
    for (let i = 0; i < count; i++) {
      const target = (i / (count - 1)) * total;
      while (seg < cum.length - 2 && cum[seg + 1] < target) seg++;
      const span = cum[seg + 1] - cum[seg];
      const frac = span < 1e-6 ? 0 : (target - cum[seg]) / span;
      out.push({
        x: pts[seg].x + (pts[seg + 1].x - pts[seg].x) * frac,
        y: pts[seg].y + (pts[seg + 1].y - pts[seg].y) * frac,
      });
    }
    return out;
  }

  function pointsToStr(pts) {
    return pts.map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ');
  }

  function pointsToPathD(pts) {
    if (!pts.length) return '';
    return pts.map((p, i) => (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' ');
  }

  function cancelSeriesDraw(entry) {
    const line = entry.polyline;
    line.classList.remove('is-drawing');
    line.style.strokeDasharray = '';
    line.style.strokeDashoffset = '';
    line.style.animationDelay = '';
    line.style.removeProperty('--line-len');
    entry.dots.forEach(dot => {
      dot.classList.remove('is-blooming');
      dot.style.animationDelay = '';
    });
  }

  function animateDotsBloom(dots, delayMs) {
    if (isReducedMotion() || lastInputWasKeyboard || !dots || !dots.length) return;
    const subtle = isSubtleMotion();
    dots.forEach((dot, idx) => {
      const dDelay = subtle ? 0 : Math.min(delayMs + (idx % 8) * 14, 340);
      dot.style.animationDelay = dDelay + 'ms';
      dot.classList.add('is-blooming');
      const onDotEnd = event => {
        if (event.target !== dot || event.animationName !== 'chart-dot-bloom') return;
        dot.removeEventListener('animationend', onDotEnd);
        dot.classList.remove('is-blooming');
        dot.style.animationDelay = '';
      };
      dot.addEventListener('animationend', onDotEnd);
    });
  }

  function animateSingleSeriesDraw(entry, delayMs, dots) {
    if (isReducedMotion() || lastInputWasKeyboard) return;
    const subtle = isSubtleMotion();
    const line = entry.polyline;
    cancelSeriesDraw(entry);
    if (!subtle) {
      let length = 1200;
      try {
        if (typeof line.getTotalLength === 'function') length = Math.max(1, Math.ceil(line.getTotalLength()));
      } catch (error) { /* fallback length */ }
      line.style.setProperty('--line-len', String(length));
      line.style.strokeDasharray = String(length);
      line.style.strokeDashoffset = String(length);
      line.style.animationDelay = delayMs + 'ms';
      void line.getBoundingClientRect();
      line.classList.add('is-drawing');
      const onEnd = event => {
        if (event.target !== line || event.animationName !== 'chart-line-draw') return;
        line.removeEventListener('animationend', onEnd);
        line.classList.remove('is-drawing');
        line.style.strokeDasharray = '';
        line.style.strokeDashoffset = '';
        line.style.animationDelay = '';
        line.style.removeProperty('--line-len');
      };
      line.addEventListener('animationend', onEnd);
    }
    animateDotsBloom(dots || entry.dots, subtle ? 0 : delayMs + 100);
  }

  const chartCtrl = {
    mounted: false,
    mode: null,
    morphRaf: 0,
    hoveredIndex: -1,
    viewState: null,
    seriesMap: new Map(),
    legendMap: new Map(),
    yTickMap: new Map(),
    xTickMap: new Map(),
    els: null,
  };

  function cancelChartMorph() {
    if (chartCtrl.morphRaf) {
      cancelAnimationFrame(chartCtrl.morphRaf);
      chartCtrl.morphRaf = 0;
    }
  }

  function resetChartCtrl() {
    cancelChartMorph();
    chartCtrl.mounted = false;
    chartCtrl.mode = null;
    chartCtrl.hoveredIndex = -1;
    chartCtrl.viewState = null;
    chartCtrl.seriesMap.clear();
    chartCtrl.legendMap.clear();
    chartCtrl.yTickMap.clear();
    chartCtrl.xTickMap.clear();
    chartCtrl.els = null;
  }

  function setHoveredSeries(index) {
    if (!chartCtrl.mounted || !chartCtrl.els) return;
    const { svgEl, legendEl } = chartCtrl.els;
    chartCtrl.hoveredIndex = index;
    const active = index >= 0;
    svgEl.classList.toggle('chart-hovering', active);
    svgEl.querySelectorAll('.chart-line').forEach(line => {
      line.classList.toggle('chart-line-active', active && Number(line.dataset.series) === index);
    });
    svgEl.querySelectorAll('.chart-dot').forEach(dot => {
      dot.classList.toggle('chart-dot-active', active && Number(dot.dataset.series) === index);
    });
    legendEl.querySelectorAll('.chart-legend-item').forEach(item => {
      item.classList.toggle('chart-legend-active', active && Number(item.dataset.series) === index);
    });
  }

  function hideChartHover() {
    if (!chartCtrl.mounted || !chartCtrl.els) return;
    const { crosshair, crosshairY, dotsGroup, tooltip } = chartCtrl.els;
    crosshair.setAttribute('visibility', 'hidden');
    crosshairY.setAttribute('visibility', 'hidden');
    crosshair.dataset.instant = 'true';
    crosshairY.dataset.instant = 'true';
    dotsGroup.innerHTML = '';
    tooltip.hidden = true;
    setHoveredSeries(-1);
  }

  function ensureChartShell(chartEl) {
    if (chartCtrl.mounted && chartCtrl.els && chartEl.contains(chartCtrl.els.svgEl)) {
      return chartCtrl.els;
    }
    resetChartCtrl();
    chartEl.innerHTML = '';
    const summaryEl = document.createElement('p');
    summaryEl.className = 'chart-summary';
    const svgEl = makeSvgEl('svg', {
      class: 'chart-svg',
      viewBox: '0 0 ' + CHART_W + ' ' + CHART_H,
      role: 'img',
      'aria-label': '折线图',
    });
    const gridGhostLayer = makeSvgEl('g', { class: 'chart-grid-ghost-layer' });
    const yGridLayer = makeSvgEl('g', { class: 'chart-y-grid' });
    const xGridLayer = makeSvgEl('g', { class: 'chart-x-grid' });
    const axisLayer = makeSvgEl('g', { class: 'chart-axis-layer' });
    axisLayer.appendChild(makeSvgEl('line', {
      class: 'chart-axis',
      x1: CHART_BOX.left, y1: CHART_BOX.top + CHART_PLOT_H,
      x2: CHART_W - CHART_BOX.right, y2: CHART_BOX.top + CHART_PLOT_H,
    }));
    axisLayer.appendChild(makeSvgEl('line', {
      class: 'chart-axis',
      x1: CHART_BOX.left, y1: CHART_BOX.top,
      x2: CHART_BOX.left, y2: CHART_BOX.top + CHART_PLOT_H,
    }));
    const xTitleEl = makeSvgEl('text', {
      class: 'chart-label',
      x: CHART_W - CHART_BOX.right,
      y: CHART_H - 4,
      'text-anchor': 'end',
    });
    const yTitleEl = makeSvgEl('text', {
      class: 'chart-label',
      transform: 'translate(' + (window.innerWidth <= 720 ? 11 : 16) + ',' + (CHART_BOX.top + CHART_PLOT_H / 2) + ') rotate(-90)',
      'text-anchor': 'middle',
    });
    axisLayer.appendChild(xTitleEl);
    axisLayer.appendChild(yTitleEl);
    const ghostLayer = makeSvgEl('g', { class: 'chart-ghost-layer' });
    const seriesLayer = makeSvgEl('g', { class: 'chart-series-layer' });
    const crosshair = makeSvgEl('line', {
      class: 'chart-crosshair',
      id: 'chart-crosshair',
      visibility: 'hidden',
      x1: 0, y1: CHART_BOX.top,
      x2: 0, y2: CHART_BOX.top + CHART_PLOT_H,
    });
    crosshair.dataset.instant = 'true';
    const crosshairY = makeSvgEl('line', {
      class: 'chart-crosshair',
      id: 'chart-crosshair-y',
      visibility: 'hidden',
      x1: CHART_BOX.left, y1: 0,
      x2: CHART_W - CHART_BOX.right, y2: 0,
    });
    crosshairY.dataset.instant = 'true';
    const dotsGroup = makeSvgEl('g', { id: 'chart-crosshair-dots' });
    const hitbox = makeSvgEl('rect', {
      class: 'chart-hitbox',
      x: CHART_BOX.left, y: CHART_BOX.top,
      width: CHART_PLOT_W, height: CHART_PLOT_H,
      fill: 'transparent',
    });
    svgEl.append(gridGhostLayer, yGridLayer, xGridLayer, axisLayer, ghostLayer, seriesLayer, crosshair, crosshairY, dotsGroup, hitbox);

    const legendEl = document.createElement('div');
    legendEl.className = 'chart-legend';
    const noteEl = document.createElement('p');
    noteEl.className = 'chart-note';
    noteEl.hidden = true;
    const tooltip = document.createElement('div');
    tooltip.className = 'chart-tooltip';
    tooltip.hidden = true;
    chartEl.append(summaryEl, svgEl, legendEl, noteEl, tooltip);

    const fmtNum = n => Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
    hitbox.addEventListener('mousemove', event => {
      const vs = chartCtrl.viewState;
      if (!vs || !vs.allXs.length) return;
      const rect = svgEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const vx = (event.clientX - rect.left) * CHART_W / rect.width;
      const vxData = vs.xMin + (vx - CHART_BOX.left) / CHART_PLOT_W * (vs.xMax - vs.xMin);
      let nearest = vs.allXs[0];
      let best = Infinity;
      vs.allXs.forEach(x => {
        const delta = Math.abs(x - vxData);
        if (delta < best) { best = delta; nearest = x; }
      });
      const px = vs.sx(nearest).toFixed(1);
      const wasHiddenX = crosshair.getAttribute('visibility') === 'hidden';
      if (wasHiddenX) crosshair.dataset.instant = 'true';
      crosshair.style.transform = 'translate3d(' + px + 'px, 0, 0)';
      crosshair.setAttribute('visibility', 'visible');
      if (wasHiddenX) {
        requestAnimationFrame(() => { crosshair.dataset.instant = 'false'; });
      }
      const headText = vs.data.mode === 'matrix' ? fmtNum(nearest) + '元' : fmtNum(nearest) + ' km';
      const lines = [headText];
      let dots = '';
      let hoveredIndex = -1;
      let hoveredPoint = null;
      let bestPoint = Infinity;
      vs.data.series.forEach((series, seriesIndex) => {
        const point = series.points.find(p => Math.abs(p.x - nearest) < 1e-6);
        if (!point) return;
        const cx = vs.sx(point.x);
        const cy = vs.sy(point.y);
        dots += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="5" fill="' + series.color + '" stroke="' + (state.theme === 'dark' ? '#0b0f17' : '#fff') + '" stroke-width="2"/>';
        const screenX = rect.left + cx * rect.width / CHART_W;
        const screenY = rect.top + cy * rect.height / CHART_H;
        const distance = Math.hypot(event.clientX - screenX, event.clientY - screenY);
        if (distance < bestPoint) { bestPoint = distance; hoveredIndex = seriesIndex; hoveredPoint = point; }
        lines.push(series.name + '：' + fmtNum(point.y));
      });
      if (hoveredPoint) {
        const hy = vs.sy(hoveredPoint.y).toFixed(1);
        const wasHiddenY = crosshairY.getAttribute('visibility') === 'hidden';
        if (wasHiddenY) crosshairY.dataset.instant = 'true';
        crosshairY.style.transform = 'translate3d(0, ' + hy + 'px, 0)';
        crosshairY.setAttribute('visibility', 'visible');
        if (wasHiddenY) {
          requestAnimationFrame(() => { crosshairY.dataset.instant = 'false'; });
        }
        lines.splice(1, 0, '悬停：' + vs.data.series[hoveredIndex].name + '（' + fmtNum(hoveredPoint.x) + ', ' + fmtNum(hoveredPoint.y) + '）');
        setHoveredSeries(hoveredIndex);
      } else {
        crosshairY.setAttribute('visibility', 'hidden');
        crosshairY.dataset.instant = 'true';
        setHoveredSeries(-1);
      }
      dotsGroup.innerHTML = dots;
      tooltip.innerHTML = '<div class="chart-tip-head">' + escapeHtml(lines[0]) + '</div><div class="chart-tip-body">' + lines.slice(1).map(escapeHtml).join('\n') + '</div>';
      tooltip.hidden = false;
      const area = chartEl.getBoundingClientRect();
      const tipW = tooltip.offsetWidth || 156;
      const tipH = tooltip.offsetHeight || 120;
      const svgLeft = rect.left - area.left;
      const svgTop = rect.top - area.top;
      const svgRight = rect.right - area.left;
      const svgBottom = rect.bottom - area.top;
      const mouseX = event.clientX - area.left;
      const mouseY = event.clientY - area.top;
      let tx = mouseX + 14;
      if (tx + tipW > svgRight - 8) tx = mouseX - tipW - 14;
      tx = Math.max(svgLeft + 6, Math.min(tx, svgRight - tipW - 6));
      let ty = mouseY - 12;
      if (ty + tipH > svgBottom - 6) ty = mouseY - tipH - 12;
      ty = Math.max(svgTop + 6, Math.min(ty, Math.max(svgTop + 6, svgBottom - tipH - 6)));
      tooltip.style.transform = 'translate3d(' + tx.toFixed(1) + 'px, ' + ty.toFixed(1) + 'px, 0)';
    });
    hitbox.addEventListener('mouseleave', hideChartHover);

    legendEl.addEventListener('mouseover', event => {
      const item = event.target.closest('.chart-legend-item');
      if (!item || !legendEl.contains(item)) return;
      const idx = Number(item.dataset.series);
      if (Number.isInteger(idx) && idx >= 0) setHoveredSeries(idx);
    });
    legendEl.addEventListener('mouseout', event => {
      const item = event.target.closest('.chart-legend-item');
      if (!item) return;
      if (event.relatedTarget && item.contains(event.relatedTarget)) return;
      setHoveredSeries(-1);
    });

    chartCtrl.mounted = true;
    chartCtrl.els = {
      chartEl, summaryEl, svgEl, gridGhostLayer, yGridLayer, xGridLayer,
      xTitleEl, yTitleEl, ghostLayer, seriesLayer, crosshair, crosshairY,
      dotsGroup, hitbox, legendEl, noteEl, tooltip,
    };
    return chartCtrl.els;
  }

  function tickKeyOf(v) {
    return String(Math.round(v * 1e4) / 1e4);
  }

  function syncTicks(layer, ghostLayer, tickMap, values, axis, scaleFn, allowMotion) {
    const nextKeys = new Set();
    const isY = axis === 'y';
    values.forEach(val => {
      const key = tickKeyOf(val);
      nextKeys.add(key);
      const pos = scaleFn(val);
      const labelText = isY
        ? String(Math.round(val))
        : (Number.isInteger(val) ? String(val) : String(Math.round(val * 100) / 100));
      let entry = tickMap.get(key);
      if (!entry) {
        const g = makeSvgEl('g', { class: 'chart-tick-group' + (allowMotion ? ' chart-tick-enter' : ''), 'data-tick-key': key });
        const line = isY
          ? makeSvgEl('line', { class: 'chart-grid', x1: CHART_BOX.left, y1: 0, x2: CHART_W - CHART_BOX.right, y2: 0 })
          : makeSvgEl('line', { class: 'chart-grid', x1: 0, y1: CHART_BOX.top, x2: 0, y2: CHART_BOX.top + CHART_PLOT_H });
        const text = isY
          ? makeSvgEl('text', { class: 'chart-label', x: CHART_BOX.left - 5, y: 3.5, 'text-anchor': 'end' })
          : makeSvgEl('text', { class: 'chart-label', x: 0, y: CHART_BOX.top + CHART_PLOT_H + 13, 'text-anchor': 'middle' });
        text.textContent = labelText;
        g.append(line, text);
        g.style.transform = isY ? 'translate3d(0, ' + pos.toFixed(1) + 'px, 0)' : 'translate3d(' + pos.toFixed(1) + 'px, 0, 0)';
        if (allowMotion) {
          g.addEventListener('animationend', () => g.classList.remove('chart-tick-enter'), { once: true });
        }
        layer.appendChild(g);
        entry = { g, text, pos };
        tickMap.set(key, entry);
      } else {
        entry.text.textContent = labelText;
        if (Math.abs(entry.pos - pos) >= 0.2) {
          entry.pos = pos;
          entry.g.style.transform = isY ? 'translate3d(0, ' + pos.toFixed(1) + 'px, 0)' : 'translate3d(' + pos.toFixed(1) + 'px, 0, 0)';
        }
      }
    });
    for (const [key, entry] of [...tickMap.entries()]) {
      if (nextKeys.has(key)) continue;
      if (allowMotion) {
        const ghost = isY
          ? makeSvgEl('line', { class: 'chart-grid-ghost', x1: CHART_BOX.left, y1: entry.pos.toFixed(1), x2: CHART_W - CHART_BOX.right, y2: entry.pos.toFixed(1) })
          : makeSvgEl('line', { class: 'chart-grid-ghost', x1: entry.pos.toFixed(1), y1: CHART_BOX.top, x2: entry.pos.toFixed(1), y2: CHART_BOX.top + CHART_PLOT_H });
        ghostLayer.appendChild(ghost);
        const drop = () => ghost.remove();
        ghost.addEventListener('animationend', drop, { once: true });
        setTimeout(drop, 240);
      }
      entry.g.remove();
      tickMap.delete(key);
    }
  }

  function renderChart(matrixMode, options = true) {
    const opts = typeof options === 'boolean' ? { animate: options, firstReveal: options } : (options || {});
    const allowAnimate = opts.animate !== false;
    const data = buildChartData(matrixMode);
    const allPoints = data.series.flatMap(series => series.points);
    const chartEl = $('#chart-view');
    if (data.empty || !allPoints.length) {
      resetChartCtrl();
      chartEl.innerHTML = '<p class="chart-note">无可绘制数据</p>';
      return;
    }

    const hadShell = chartCtrl.mounted && chartCtrl.els && chartEl.contains(chartCtrl.els.svgEl);
    const els = ensureChartShell(chartEl);
    const isFullEntrance = !hadShell || Boolean(opts.firstReveal) || chartCtrl.mode !== data.mode;
    const modeChanged = hadShell && chartCtrl.mode !== data.mode;
    chartCtrl.mode = data.mode;
    const canMotion = allowAnimate && !isReducedMotion() && !lastInputWasKeyboard;
    const subtle = isSubtleMotion();

    cancelChartMorph();
    if (modeChanged) {
      els.ghostLayer.innerHTML = '';
      els.gridGhostLayer.innerHTML = '';
    }

    const xMin = Math.min(...allPoints.map(p => p.x));
    let xMax = Math.max(...allPoints.map(p => p.x));
    if (xMax === xMin) xMax = xMin + 1;
    const yMaxRaw = Math.max(...allPoints.map(p => p.y));
    let yMax, yTicks;
    if (data.mode === 'matrix' && state.kmScaleMode === 'absolute') {
      // 矩阵折线图纵轴是公里，数值刻度按 kmStep 整点铺开
      const step = state.kmStep > 0 ? state.kmStep : 10;
      yMax = Math.max(step, Math.ceil((yMaxRaw || 0) / step) * step);
      yTicks = [];
      for (let y = 0; y <= yMax + 1e-9; y += step) yTicks.push(Math.round(y * 1e6) / 1e6);
    } else {
      yMax = yMaxRaw ? Math.ceil(yMaxRaw / 4) * 4 : 4;
      yTicks = [0, 1, 2, 3, 4].map(i => yMax * i / 4);
    }
    let xTicks;
    if (data.mode === 'matrix') {
      xTicks = matrixFares();
      if (!xTicks.includes(xMin)) xTicks.unshift(xMin);
      if (!xTicks.includes(xMax)) xTicks.push(xMax);
    } else if (state.kmScaleMode === 'absolute') {
      xTicks = [];
      const step = state.kmStep > 0 ? state.kmStep : 10;
      const firstTick = Math.floor((xMin - 1e-9) / step) * step;
      for (let x = firstTick; x <= xMax + 1e-9; x += step) xTicks.push(Math.round(x * 1e6) / 1e6);
      if (!xTicks.some(t => Math.abs(t - xMin) < 1e-6)) xTicks.unshift(xMin);
      if (!xTicks.some(t => Math.abs(t - xMax) < 1e-6)) xTicks.push(xMax);
    } else {
      const rawStep = (xMax - xMin) / 6;
      const mag = Math.pow(10, Math.floor(Math.log10(rawStep || 1)));
      const norm = rawStep / mag;
      const xStep = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
      xTicks = [];
      const firstTick = Math.ceil((xMin - 1e-9) / xStep) * xStep;
      for (let x = firstTick; x <= xMax + 1e-9; x += xStep) xTicks.push(Math.round(x * 1e6) / 1e6);
      if (!xTicks.length || xTicks[0] > xMin + 1e-9) xTicks.unshift(xMin);
    }
    const sx = x => CHART_BOX.left + (x - xMin) / (xMax - xMin) * CHART_PLOT_W;
    const sy = y => CHART_BOX.top + CHART_PLOT_H - y / yMax * CHART_PLOT_H;
    const allXs = [...new Set(data.series.flatMap(series => series.points.map(p => p.x)))].sort((a, b) => a - b);

    const tickMotion = canMotion && !isFullEntrance;
    syncTicks(els.yGridLayer, els.gridGhostLayer, chartCtrl.yTickMap, yTicks, 'y', sy, tickMotion);
    syncTicks(els.xGridLayer, els.gridGhostLayer, chartCtrl.xTickMap, xTicks, 'x', sx, tickMotion);
    els.xTitleEl.textContent = data.xLabel;
    els.yTitleEl.textContent = data.yLabel;

    const nextIds = new Set(data.series.map(s => s.id || s.name));
    for (const [cityId, entry] of [...chartCtrl.seriesMap.entries()]) {
      if (nextIds.has(cityId)) continue;
      if (canMotion && !isFullEntrance && entry.currentPoints.length > 1) {
        const ghost = makeSvgEl('path', {
          class: 'chart-line-ghost',
          d: pointsToPathD(entry.currentPoints),
          stroke: entry.color || 'currentColor',
        });
        els.ghostLayer.appendChild(ghost);
        const drop = () => ghost.remove();
        ghost.addEventListener('animationend', drop, { once: true });
        setTimeout(drop, 260);
      }
      entry.group.remove();
      chartCtrl.seriesMap.delete(cityId);
    }
    for (const [cityId, item] of [...chartCtrl.legendMap.entries()]) {
      if (nextIds.has(cityId)) continue;
      item.remove();
      chartCtrl.legendMap.delete(cityId);
    }

    const morphTasks = [];
    const newEntries = [];
    const syncDotsToPoints = (entry, seriesIndex, series, targetPts, markNew) => {
      const created = [];
      while (entry.dots.length > targetPts.length) {
        entry.dots.pop().remove();
      }
      targetPts.forEach((pt, idx) => {
        const rawPt = series.points[idx];
        let dot = entry.dots[idx];
        if (!dot) {
          dot = makeSvgEl('circle', {
            class: 'chart-dot',
            r: '3.5',
            cx: pt.x.toFixed(1),
            cy: pt.y.toFixed(1),
            fill: series.color,
            'data-series': seriesIndex,
            'data-x': rawPt.x,
            'data-y': rawPt.y,
          });
          entry.group.appendChild(dot);
          entry.dots.push(dot);
          if (markNew) created.push(dot);
        } else {
          dot.setAttribute('data-series', String(seriesIndex));
          dot.setAttribute('data-x', String(rawPt.x));
          dot.setAttribute('data-y', String(rawPt.y));
          dot.setAttribute('fill', series.color);
        }
      });
      return created;
    };

    data.series.forEach((series, seriesIndex) => {
      const cityId = series.id || series.name;
      const targetPts = series.points.map(p => ({ x: sx(p.x), y: sy(p.y) }));
      let entry = chartCtrl.seriesMap.get(cityId);
      const isNew = !entry;
      if (isNew) {
        const group = makeSvgEl('g', { class: 'chart-series-group', 'data-city-id': cityId });
        const polyline = makeSvgEl('polyline', {
          class: 'chart-line',
          'data-series': seriesIndex,
          fill: 'none',
          stroke: series.color,
          'stroke-width': '2',
          'stroke-linejoin': 'round',
          points: pointsToStr(targetPts),
        });
        group.appendChild(polyline);
        els.seriesLayer.appendChild(group);
        entry = { group, polyline, dots: [], currentPoints: targetPts.map(p => ({ x: p.x, y: p.y })), color: series.color };
        syncDotsToPoints(entry, seriesIndex, series, targetPts, false);
        chartCtrl.seriesMap.set(cityId, entry);
        newEntries.push(entry);
      } else {
        els.seriesLayer.appendChild(entry.group);
        entry.color = series.color;
        entry.polyline.setAttribute('data-series', String(seriesIndex));
        entry.polyline.setAttribute('stroke', series.color);

        const prevPts = entry.currentPoints;
        const sameLen = prevPts.length === targetPts.length;
        let changed = !sameLen;
        if (!changed) {
          for (let i = 0; i < targetPts.length; i++) {
            if (Math.abs(prevPts[i].x - targetPts[i].x) >= 0.5 || Math.abs(prevPts[i].y - targetPts[i].y) >= 0.5) {
              changed = true;
              break;
            }
          }
        }
        if (changed && canMotion && !isFullEntrance && prevPts.length > 0 && targetPts.length > 0) {
          cancelSeriesDraw(entry);
          const count = Math.max(prevPts.length, targetPts.length, 2);
          const fromLine = sameLen ? prevPts.map(p => ({ x: p.x, y: p.y })) : resamplePoints(prevPts, count);
          const toLine = sameLen ? targetPts.map(p => ({ x: p.x, y: p.y })) : resamplePoints(targetPts, count);
          const oldDotLen = entry.dots.length;
          const dotFrom = targetPts.map((tp, idx) => {
            if (idx < prevPts.length) return { x: prevPts[idx].x, y: prevPts[idx].y };
            const mapped = prevPts.length === 1 ? prevPts[0] : resamplePoints(prevPts, targetPts.length)[idx];
            return { x: mapped.x, y: mapped.y };
          });
          const createdDots = syncDotsToPoints(entry, seriesIndex, series, targetPts, true);
          morphTasks.push({
            entry, fromLine, toLine, targetPts, dotFrom, createdDots, hadNewDots: targetPts.length > oldDotLen,
          });
        } else {
          if (changed || isFullEntrance) cancelSeriesDraw(entry);
          entry.polyline.setAttribute('points', pointsToStr(targetPts));
          entry.currentPoints = targetPts.map(p => ({ x: p.x, y: p.y }));
          syncDotsToPoints(entry, seriesIndex, series, targetPts, false);
          entry.dots.forEach((dot, idx) => {
            dot.setAttribute('cx', targetPts[idx].x.toFixed(1));
            dot.setAttribute('cy', targetPts[idx].y.toFixed(1));
          });
        }
      }

      let legendItem = chartCtrl.legendMap.get(cityId);
      if (!legendItem) {
        legendItem = document.createElement('span');
        legendItem.className = 'chart-legend-item';
        legendItem.dataset.cityId = cityId;
        const swatch = document.createElement('i');
        swatch.className = 'chart-swatch';
        const labelNode = document.createTextNode(series.name);
        legendItem.append(swatch, labelNode);
        chartCtrl.legendMap.set(cityId, legendItem);
      } else {
        legendItem.lastChild.textContent = series.name;
      }
      legendItem.dataset.series = String(seriesIndex);
      legendItem.firstChild.style.background = series.color;
      els.legendEl.appendChild(legendItem);
    });

    els.summaryEl.textContent = '';
    els.summaryEl.hidden = true;
    els.noteEl.textContent = '';
    els.noteEl.hidden = true;
    chartCtrl.viewState = { data, sx, sy, xMin, xMax, allXs };
    if (chartCtrl.hoveredIndex >= data.series.length) setHoveredSeries(-1);
    else if (chartCtrl.hoveredIndex >= 0) setHoveredSeries(chartCtrl.hoveredIndex);
    els.crosshair.setAttribute('visibility', 'hidden');
    els.crosshairY.setAttribute('visibility', 'hidden');
    els.crosshair.dataset.instant = 'true';
    els.crosshairY.dataset.instant = 'true';
    els.dotsGroup.innerHTML = '';
    els.tooltip.hidden = true;

    if (canMotion) {
      if (isFullEntrance) {
        data.series.forEach((series, idx) => {
          const entry = chartCtrl.seriesMap.get(series.id || series.name);
          if (entry) animateSingleSeriesDraw(entry, subtle ? 0 : Math.min(idx * 35, 240));
        });
      } else {
        newEntries.forEach((entry, idx) => {
          animateSingleSeriesDraw(entry, subtle ? 0 : Math.min(idx * 35, 140));
        });
        if (morphTasks.length) {
          const duration = subtle ? 220 : 340;
          const startedAt = performance.now();
          const step = now => {
            const rawT = Math.min(1, (now - startedAt) / duration);
            const eased = easeFluid(rawT);
            morphTasks.forEach(task => {
              const curLine = rawT >= 1
                ? task.targetPts
                : task.fromLine.map((fp, i) => ({
                  x: fp.x + (task.toLine[i].x - fp.x) * eased,
                  y: fp.y + (task.toLine[i].y - fp.y) * eased,
                }));
              task.entry.polyline.setAttribute('points', pointsToStr(curLine));
              task.entry.currentPoints = curLine.map(p => ({ x: p.x, y: p.y }));
              task.entry.dots.forEach((dot, i) => {
                const tp = task.targetPts[i];
                if (!tp) return;
                const fp = task.dotFrom[i] || tp;
                const cx = rawT >= 1 ? tp.x : fp.x + (tp.x - fp.x) * eased;
                const cy = rawT >= 1 ? tp.y : fp.y + (tp.y - fp.y) * eased;
                dot.setAttribute('cx', cx.toFixed(1));
                dot.setAttribute('cy', cy.toFixed(1));
              });
            });
            if (rawT < 1) {
              chartCtrl.morphRaf = requestAnimationFrame(step);
            } else {
              chartCtrl.morphRaf = 0;
            }
          };
          morphTasks.forEach(task => {
            if (task.hadNewDots && task.createdDots.length) {
              animateDotsBloom(task.createdDots, 0);
            }
          });
          chartCtrl.morphRaf = requestAnimationFrame(step);
        }
      }
    }
  }

  let wasViewSwitchHidden = true;
  function syncViewVisibility(matrixMode, options = {}) {
    const tableArea = $('#fare-table').closest('.table-scroll');
    const tableVisible = !tableArea.hidden;
    const viewSwitchEl = $('#view-switch');
    const justShown = wasViewSwitchHidden && tableVisible;
    viewSwitchEl.hidden = !tableVisible;
    wasViewSwitchHidden = !tableVisible;
    const chartMode = state.viewMode === 'chart' && tableVisible;
    const chartWasHidden = $('#chart-view').hidden;
    $('#fare-table').hidden = chartMode;
    $('#chart-view').hidden = !chartMode;
    const chartOpts = $('.chart-options');
    if (chartOpts) chartOpts.hidden = !chartMode;
    if (chartMode && typeof updateScaleSeg === "function") updateScaleSeg(true);
    document.querySelectorAll('[data-view-mode]').forEach(button => {
      const active = button.dataset.viewMode === state.viewMode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    if (chartMode) {
      renderChart(matrixMode, {
        animate: options.animateChart !== false,
        firstReveal: chartWasHidden || Boolean(options.transitionView),
      });
    }
    if (options.transitionView) {
      replayClass(chartMode ? $('#chart-view') : $('#fare-table'), 'is-view-entering');
    }
    if (tableVisible && typeof updateViewSeg === 'function') {
      updateViewSeg(justShown);
    }
  }

  function visibleCities() {
    // 支持空格/逗号分隔的多个关键词，一次筛出多座城市便于勾选对比。
    const terms = $('#city-search').value.trim().split(/[\s,，]+/).filter(Boolean);
    if (!terms.length) return cities;
    return cities.filter(city => terms.some(term => city.name.includes(term)));
  }

  function cityCollapseLimit() {
    return window.innerWidth <= 720 ? 10 : 12;
  }

  function renderCities(animateRevealFrom = -1) {
    const list = visibleCities();
    const type = state.mode === 'single' ? 'radio' : 'checkbox';
    const searching = $('#city-search').value.trim().length > 0;
    const limit = cityCollapseLimit();
    const regularList = list.filter(c => !SPECIAL_CITY_NAMES.has(c.name));
    const specialList = list.filter(c => SPECIAL_CITY_NAMES.has(c.name));
    const shouldCollapse = !searching && !state.cityListExpanded && regularList.length > limit;
    let displayRegular = regularList;
    let hiddenCount = 0;
    if (shouldCollapse) {
      const head = regularList.slice(0, limit);
      const headIds = new Set(head.map(c => c.id));
      const extraSelected = regularList.slice(limit).filter(c => state.selected.has(c.id) && !headIds.has(c.id));
      displayRegular = [...head, ...extraSelected];
      const extraSpecialSelected = specialList.filter(c => state.selected.has(c.id));
      hiddenCount = list.length - displayRegular.length - extraSpecialSelected.length;
    }
    const displaySpecial = shouldCollapse
      ? specialList.filter(c => state.selected.has(c.id))
      : specialList;

    const regularHtml = displayRegular.map((city, idx) => {
      const enter = animateRevealFrom >= 0 && idx >= animateRevealFrom;
      const delay = enter ? WAVE_DELAYS[Math.min(idx - animateRevealFrom, WAVE_DELAYS.length - 1)] : 0;
      return `<label class="city-option${enter ? ' chip-enter' : ''}"${enter ? ' style="animation-delay:' + delay + 'ms"' : ''}>
        <input type="${type}" name="city" value="${escapeHtml(city.id)}"${state.selected.has(city.id) ? ' checked' : ''}>
        <span>${escapeHtml(city.name)}</span>
      </label>`;
    }).join('');

    const specialHtml = displaySpecial.length
      ? '<div class="city-special-row">' + displaySpecial.map((city, idx) => {
          const isStation = city.name === '天津';
          const cls = isStation ? 'special-city is-station' : 'special-city is-legacy';
          const label = isStation ? '天津（站数）' : '上海·旧（旧规）';
          const enter = animateRevealFrom >= 0;
          const delay = enter ? WAVE_DELAYS[Math.min(idx, WAVE_DELAYS.length - 1)] : 0;
          return `<label class="city-option ${cls}${enter ? ' chip-enter' : ''}"${enter ? ' style="animation-delay:' + delay + 'ms"' : ''}>
            <input type="${type}" name="city" value="${escapeHtml(city.id)}"${state.selected.has(city.id) ? ' checked' : ''}>
            <span>${label}</span>
          </label>`;
        }).join('') + '</div>'
      : '';

    $('#city-list').innerHTML = (regularHtml + specialHtml) || '<p>无匹配城市</p>';
    const toggleBtn = $('#city-list-toggle');
    if (toggleBtn) {
      if (!searching && regularList.length > limit) {
        toggleBtn.hidden = false;
        toggleBtn.textContent = state.cityListExpanded
          ? '收起'
          : '+' + hiddenCount + ' 城';
        toggleBtn.setAttribute('aria-expanded', String(state.cityListExpanded));
      } else {
        toggleBtn.hidden = true;
      }
    }
    $('#selected-count').textContent = '已选 ' + state.selected.size + ' 城';
    $('#select-all').hidden = state.mode === 'single';
  }

  const GROUP_KEY = 'metro-fare.cityGroups';
  function loadGroups() {
    try {
      const data = JSON.parse(localStorage.getItem(GROUP_KEY) || '[]');
      return Array.isArray(data) ? data.filter(g => g && typeof g.name === 'string' && Array.isArray(g.cityIds)) : [];
    } catch (error) { return []; }
  }
  function saveGroups(groups) {
    try { localStorage.setItem(GROUP_KEY, JSON.stringify(groups)); } catch (error) { /* 存储不可用时保持内存态 */ }
  }
  function renderGroups() {
    const groups = loadGroups();
    $('#group-count').textContent = groups.length + ' 组';
    $('#group-list').innerHTML = groups.map((group, index) =>
      '<div class="group-item" style="animation-delay:' + WAVE_DELAYS[Math.min(index, WAVE_DELAYS.length - 1)] + 'ms">'
      + '<span class="group-name" title="' + escapeHtml(group.name) + '">' + escapeHtml(group.name) + '</span>'
      + '<span class="group-size">' + group.cityIds.length + ' 城</span>'
      + '<button type="button" class="group-load" data-group-action="load" data-index="' + index + '">载入</button>'
      + '<button type="button" class="group-rename" data-group-action="rename" data-index="' + index + '">重命名</button>'
      + '<button type="button" class="hold-to-delete group-delete" data-group-action="delete" data-index="' + index + '" aria-label="长按删除城市组 ' + escapeHtml(group.name) + '"><span class="hold-fill" aria-hidden="true"></span><span class="hold-label">长按删除</span></button>'
      + '</div>').join('') || '';
    const deleteButtons = $('#group-list')?.querySelectorAll('[data-group-action="delete"]') || [];
    deleteButtons.forEach(button => {
      const idx = Number(button.dataset.index);
      attachHoldToDelete(button, () => {
        const current = loadGroups();
        const removed = current[idx];
        if (!removed) return;
        current.splice(idx, 1);
        saveGroups(current);
        renderGroups();
        showToast('已删除城市组「' + removed.name + '」', { duration: 3000 });
      }, '删除城市组');
    });
  }
  function saveCurrentGroup() {
    const name = $('#group-name').value.trim();
    if (!name || !state.selected.size) { $('#group-name').focus(); return; }
    const groups = loadGroups();
    const cityIds = [...state.selected];
    const existing = groups.findIndex(group => group.name === name);
    if (existing >= 0) groups[existing] = { name, cityIds };
    else groups.push({ name, cityIds });
    saveGroups(groups);
    $('#group-name').value = '';
    renderGroups();
  }
  $('#group-save').addEventListener('click', saveCurrentGroup);
  $('#group-name').addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); saveCurrentGroup(); }
  });
  $('#group-list').addEventListener('click', event => {
    const button = event.target.closest('[data-group-action]');
    if (!button) return;
    const index = Number(button.dataset.index);
    const action = button.dataset.groupAction;
    const groups = loadGroups();
    const group = groups[index];
    if (!group) return;
    if (action === 'load') {
      state.selected = new Set(group.cityIds.filter(id => byId.has(id)));
      renderCities();
      renderResults({ animateRows: true });
      triggerFlash($('#selected-count'));
    } else if (action === 'rename') {
      const name = window.prompt('重命名城市组', group.name);
      if (name && name.trim()) { group.name = name.trim(); saveGroups(groups); renderGroups(); }
    }
  });

  function resultRow(row, lowest) {
    const hasFare = row.kind === 'fare';
    const isLowest = hasFare && row.fare === lowest;
    const fare = hasFare ? row.fare : '不适用';
    const difference = hasFare ? row.fare - lowest : '—';
    return `<tr class="${(isLowest ? 'cheapest' : '')}" data-row-id="${escapeHtml(row.city.id)}">
      <td>${escapeHtml(row.city.name)}</td>
      <td class="fare-number">${fare}</td>
      <td>${difference}</td>
      <td><button class="detail-button" data-detail="${escapeHtml(row.city.id)}">规则</button></td>
    </tr>`;
  }

  function renderResults(options = {}) {
    const parsed = parseDistance(state.distance);
    const missingDistance = state.distance.trim() === '';
    const matrixMode = missingDistance;
    const showTutorial = !matrixMode && state.selected.size === 0;
    const error = missingDistance ? '' : parsed.error || '';
    $('#distance-error').textContent = error;
    $('#distance-error').hidden = !error;
    $('#distance').setAttribute('aria-invalid', String(Boolean(error)));
    $('#query-tutorial').hidden = !showTutorial;
    $('.result-actions').hidden = showTutorial || matrixMode;
    $('#results-title').textContent = matrixMode ? '票价对比'
      : showTutorial ? '选择城市' : parsed.error ? '票价查询' : parsed.km + ' 公里票价';
    rows = matrixMode || parsed.error || showTutorial
      ? []
      : compare([...state.selected].map(id => byId.get(id)), state.distance, state.sort, { capAtNetworkMax: !state.allowOverflow });
    if (rows.length && state.sortDir === 'desc') {
      if (state.sort === 'name') {
        rows.reverse();
      } else {
        const valid = rows.filter(row => row.kind === 'fare').reverse();
        const unsupported = rows.filter(row => row.kind !== 'fare');
        rows = [...valid, ...unsupported];
      }
    }
    $('#export-csv').disabled = rows.length === 0;
    const empty = !showTutorial && !matrixMode && parsed.error ? '里程无效' : '';
    $('#empty-state').hidden = !empty;
    $('#empty-state').textContent = empty;
    const hideTableArea = showTutorial || Boolean(empty);
    const tableArea = $('#fare-table').closest('.table-scroll');
    $('#fare-table').hidden = hideTableArea;
    tableArea.hidden = hideTableArea;
    tableArea.classList.toggle('matrix-scroll', matrixMode);
    const rangeInline = $('#matrix-range-inline');
    if (rangeInline) rangeInline.hidden = !matrixMode;
    if (matrixMode && typeof syncMatrixBoundsToInputs === "function") syncMatrixBoundsToInputs();
    $('#fare-table').classList.toggle('matrix-table', matrixMode);
    $('#fare-table thead tr').innerHTML = matrixMode ? matrixHeader() : fareHeader();
    const validRows = rows.filter(row => row.kind === 'fare');
    const lowest = validRows.length ? Math.min(...validRows.map(row => row.fare)) : null;
    $('#fare-rows').innerHTML = matrixMode ? matrixRows()
      : rows.map(row => resultRow(row, lowest)).join('');
    if (options.animateRows) applyRowWave($('#fare-rows'));
    animateFareNumbers();
    if (matrixMode) state.detail = null;
    else if (!state.selected.has(state.detail)) state.detail = rows[0]?.city.id;
    renderDetail(Boolean(options.revealDetail));
    syncViewVisibility(matrixMode, { animateChart: options.animateChart !== false });
  }

  function renderDetail(reveal = false) {
    const panel = $('#rule-detail');
    const city = byId.get(state.detail);
    panel.hidden = !city || rows.length === 0;
    if (!city || !rows.length) return;
    const result = calculate(city, state.distance, { capAtNetworkMax: !state.allowOverflow });
    const tiers = city.tiers.map((tier, index) => {
      const active = result.kind === 'fare' && result.fare === tier.fare;
      const delay = WAVE_DELAYS[Math.min(index, WAVE_DELAYS.length - 1)];
      return '<span class="tier ' + (active ? 'active' : '') + '" style="animation-delay:' + delay + 'ms"><strong>'
        + tier.fare + ' 元</strong>≤ ' + tier.upTo + ' 公里</span>';
    });
    if (city.pricing === 'distance') {
      let continuation = '';
      if (city.capFare != null) continuation = city.capFare + ' 元封顶';
      else if (city.stepKm) continuation = '后续每 ' + city.stepKm + ' 公里加 1 元';
      if (continuation) {
        tiers.push('<span class="tier ' + (result.extended ? 'active' : '') + '" style="animation-delay:' + WAVE_DELAYS[WAVE_DELAYS.length - 1] + 'ms">' + continuation + '</span>');
      }
    }
    panel.innerHTML = `<div class="rule-heading">
      <h3 id="rule-title">${escapeHtml(city.name)}计价规则</h3>
      <a class="detail-button detail-link" href="${escapeHtml(city.sources[0]?.url || '#')}" target="_blank" rel="noopener noreferrer">来源详情</a>
    </div>
    <p class="rule-description">${escapeHtml(interval(result))}</p>
    <p>${escapeHtml(city.rule)}</p>
    <div class="tier-list">${tiers.join('')}</div>`;
    if (reveal) replayClass(panel, 'is-revealing');
  }

  function sourceText(source) {
    return escapeHtml(source.title || source.type || '');
  }

  function renderRuleTierStrip(city) {
    const tiers = Array.isArray(city.tiers) ? city.tiers : [];
    if (!tiers.length) return '';
    const hasPolicyCap = Number.isFinite(city.capFare) && city.capFare > 0;
    const blocks = [];
    const fmtKm = v => (Number.isInteger(v) ? String(v) : String(+v.toFixed(1))) + 'km';
    const first = tiers[0];
    blocks.push({
      stepKm: Number(first.upTo),
      fareStart: Number(first.fare),
      fareEnd: Number(first.fare),
      isBase: true,
      isCap: hasPolicyCap && Number(first.fare) === city.capFare,
      fromKm: 0,
      toKm: Number(first.upTo),
    });
    for (let i = 1; i < tiers.length; i++) {
      const prev = tiers[i - 1];
      const curr = tiers[i];
      const stepKm = +(Number(curr.upTo) - Number(prev.upTo)).toFixed(2);
      const fare = Number(curr.fare);
      const last = blocks[blocks.length - 1];
      if (!last.isBase && last.stepKm === stepKm && fare === last.fareEnd + 1) {
        last.fareEnd = fare;
        last.toKm = Number(curr.upTo);
        if (hasPolicyCap && fare === city.capFare) last.isCap = true;
      } else {
        blocks.push({
          stepKm,
          fareStart: fare,
          fareEnd: fare,
          isBase: false,
          isCap: hasPolicyCap && fare === city.capFare,
          fromKm: Number(prev.upTo),
          toKm: Number(curr.upTo),
        });
      }
    }
    const netMax = Number.isFinite(city.original?.networkMaxFare) ? city.original.networkMaxFare : null;
    const ariaText = `${city.name}分段计价规则：` + blocks.map(b => `${fmtKm(b.stepKm)} ${b.fareStart === b.fareEnd ? b.fareStart : b.fareStart + '-' + b.fareEnd}元`).join('，');
    const items = blocks.map(b => {
      const fareLabel = b.fareStart === b.fareEnd ? `${b.fareStart}元` : `${b.fareStart}-${b.fareEnd}元`;
      const tip = b.isBase
        ? `起步 ${fmtKm(b.toKm)} 内 ${fareLabel}`
        : `里程 ${b.fromKm}–${b.toKm}km，每 ${fmtKm(b.stepKm)} 加1元（${fareLabel}${b.isCap ? '，封顶' : ''}）`;
      const cls = ['rule-tier-seg', b.isBase ? 'is-base' : '', b.isCap ? 'is-cap' : ''].filter(Boolean).join(' ');
      return `<div class="${cls}" title="${escapeHtml(tip)}">`
        + `<span class="rule-tier-km">${fmtKm(b.stepKm)}</span>`
        + `<span class="rule-tier-fare">${escapeHtml(fareLabel)}${b.isCap ? '<sup class="rule-tier-badge">顶</sup>' : ''}</span>`
        + '</div>';
    }).join('');
    const maxNote = '';
    const totalSegs = blocks.length + (maxNote ? 1 : 0); const cols = Math.min(5, Math.max(1, totalSegs)); return `<div class="rule-tier-strip" style="--tier-cols:${cols}" role="group" aria-label="${escapeHtml(ariaText)}">${items}${maxNote}</div>`;
  }
  const OPENING_DATES = {
    '北京':'1969-10-01','天津':'1984-12-28','上海':'1993-05-28','上海·旧':'1993-05-28',
    '广州':'1997-06-28','广州 / 佛山':'1997-06-28','长春':'2002-10-30','大连':'2003-05-01',
    '武汉':'2004-07-28','深圳':'2004-12-28','重庆':'2005-06-18','南京':'2005-09-03',
    '成都':'2010-09-27','沈阳':'2010-09-27','佛山':'2010-11-03','西安':'2011-09-16',
    '苏州':'2012-04-28','昆明':'2012-06-28','杭州':'2012-11-24','哈尔滨':'2013-09-26',
    '郑州':'2013-12-28','长沙':'2014-04-29','宁波':'2014-05-30','无锡':'2014-07-01',
    '青岛':'2015-12-16','南昌':'2015-12-26','福州':'2016-05-18','东莞':'2016-05-27',
    '南宁':'2016-06-28','合肥':'2016-12-26','石家庄':'2017-06-26','贵阳':'2017-12-28',
    '厦门':'2017-12-31','乌鲁木齐':'2018-10-25','温州':'2019-01-23','济南':'2019-04-01',
    '兰州':'2019-06-23','常州':'2019-09-21','徐州':'2019-09-28','呼和浩特':'2019-12-29',
    '太原':'2020-12-26','洛阳':'2021-03-28','绍兴':'2021-06-28','芜湖':'2021-11-03',
    '金华':'2022-08-30','南通':'2022-11-10','台州':'2022-12-28'
  };
  const LINE_COLORS = [
    [/首都机场/, ['#B7A6CC','#7D6A96']],[/大兴机场/, ['#5B9BF0','#0049A5']],
    [/西郊线/, ['#F87171','#C8102E']],[/亦庄T1/, ['#F472B6','#C01864']],
    [/磁浮线|磁浮快线/, ['#67E8F9','#0E7490']],[/市域机场线/, ['#7DD3FC','#0369A1']],
    [/松江有轨/, ['#FCD34D','#B45309']],[/APM/, ['#60A5FA','#1D4ED8']],
    [/海珠有轨/, ['#86EFAC','#15803D']],[/黄埔有轨/, ['#FCA5A5','#B91C1C']],
    [/龙华有轨/, ['#6EE7B7','#047857']],[/坪山云巴/, ['#93C5FD','#1D4ED8']],
    [/蓉2号线/, ['#C4B5FD','#6D28D9']],[/光谷有轨/, ['#FDBA74','#C2410C']],
    [/车都有轨/, ['#F9A8D4','#BE185D']],[/江跳线/, ['#5EEAD4','#0F766E']],
    [/璧铜线/, ['#A5B4FC','#4338CA']],[/杭海城际/, ['#FB923C','#C2410C']],
    [/绍兴1号线|姑娘桥/, ['#F87171','#B91C1C']],[/杭德城际/, ['#34D399','#047857']],
    [/河西有轨/, ['#F87171','#DC2626']],[/麒麟有轨/, ['#86EFAC','#16A34A']],
    [/西户/, ['#FBBF24','#B45309']],[/高新有轨/, ['#4ADE80','#15803D']],
    [/市区主网|站数/, ['#FCA5A5','#B91C1C']],[/9号线|津滨/, ['#38BDF8','#0284C7']],
    [/浑南现代有轨/, ['#60A5FA','#2563EB']],[/201路|202路/, ['#FDE047','#A16207']],
    [/城阳有轨/, ['#5EEAD4','#0F766E']],[/滨海快线|F1/, ['#38BDF8','#0369A1']],
    [/济阳线/, ['#67E8F9','#0E7490']],[/济南云巴/, ['#A7F3D0','#047857']],
    [/54路|55路/, ['#F87171','#B91C1C']]
  ];
  function getLineColor(t) { for (const [r, c] of LINE_COLORS) if (r.test(t)) return c; return ['#E2E8F0','#334155']; }
  function splitIndependentLines(raw) {
    if (!raw) return [];
    const out = [];
    for (const part of String(raw).split(/[；;]+/).map(x => x.trim()).filter(Boolean)) {
      const ci = part.search(/[：:]/);
      if (ci > 0 && part.slice(0, ci).includes('、')) {
        const body = part.slice(ci + 1).trim();
        for (const h of part.slice(0, ci).split('、').map(x => x.trim()).filter(Boolean)) out.push(h + '：' + body);
      } else out.push(part);
    }
    return out;
  }
  function renderIndependentLines(raw) {
    const lines = splitIndependentLines(raw);
    if (!lines.length) return '';
    const items = lines.map(line => {
      const [dark, light] = getLineColor(line);
      const ci = line.search(/[：:]/);
      const body = ci > 0
        ? '<strong class="indep-line-name">' + escapeHtml(line.slice(0, ci)) + '</strong><span class="indep-line-sep">：</span><span class="indep-line-desc">' + escapeHtml(line.slice(ci + 1).trim()) + '</span>'
        : '<span class="indep-line-desc">' + escapeHtml(line) + '</span>';
      return '<div class="indep-line-item" style="--line-dark:' + dark + ';--line-light:' + light + '">' + body + '</div>';
    }).join('');
    return '<div class="independent-line-note"><span class="indep-watermark" aria-hidden="true">独立计费</span><div class="indep-lines-list">' + items + '</div></div>';
  }
  function renderSources() {
    const term = $('#source-search').value.trim().toLowerCase();
    const matches = cities.filter(city => {
      const fields = [city.name, city.independentLines, city.scope, ...city.sources.flatMap(source => [source.title, source.type])];
      return fields.some(value => String(value ?? '').toLowerCase().includes(term));
    });
    const gzIdx = matches.findIndex(c => c.name === '广州');
    const fsIdx = matches.findIndex(c => c.name === '佛山');
    const displayRows = [];
    matches.forEach((city, idx) => {
      if (gzIdx !== -1 && fsIdx !== -1 && idx === fsIdx) return;
      if (gzIdx !== -1 && fsIdx !== -1 && idx === gzIdx) {
        const fsCity = matches[fsIdx];
        displayRows.push({ ...city, name: '广州 / 佛山', rule: '广佛同网同价，' + city.rule, independentLines: [city.independentLines, fsCity.independentLines].filter(Boolean).join('；'), original: { ...city.original, effective: city.original.effective || fsCity.original.effective }, sources: fsCity.sources?.length ? fsCity.sources : city.sources });
      } else displayRows.push(city);
    });
    displayRows.sort((a, b) => (OPENING_DATES[a.name] || '9999-99-99').localeCompare(OPENING_DATES[b.name] || '9999-99-99') || a.name.localeCompare(b.name, 'zh-CN'));
    $('#source-rows').innerHTML = displayRows.map(city => {
      const od = OPENING_DATES[city.name] || '';
      return `<tr><td><div class="city-cell"><span class="city-cell-name">${escapeHtml(city.name)}</span>${od ? `<span class="city-open-pill">${od}</span>` : ''}</div></td><td><div class="source-rule-cell"><div class="source-rule-copy"><div>${escapeHtml(city.rule)}</div>${renderIndependentLines(city.independentLines)}</div>${renderRuleTierStrip(city)}</div></td><td>${escapeHtml(city.original.effective)}</td><td>${city.sources.map(sourceText).join('<br>')}<a class="detail-button detail-link" href="${escapeHtml(city.sources[0]?.url || '#')}" target="_blank" rel="noopener noreferrer">详情</a></td></tr>`;
    }).join('') || '<tr><td colspan="4">无匹配记录</td></tr>';
  }
  function openSource(id) {
    const city = byId.get(id);
    const url = city && city.sources[0]?.url;
    if (url && /^https?:\/\//i.test(url)) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    return;
  }

  const THEME_KEY = 'metro-fare.theme';
  function loadSavedTheme() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      return saved === 'light' || saved === 'dark' ? saved : state.theme;
    } catch (error) {
      return state.theme;
    }
  }
  function setupSegIndicator(container, activeSelector, variant, onSync) {
    if (!container) return () => {};
    container.dataset.segReady = 'false';
    const indicator = document.createElement('span');
    indicator.className = 'seg-indicator' + (variant ? ' seg-indicator-' + variant : '');
    indicator.setAttribute('aria-hidden', 'true');
    indicator.dataset.instant = 'true';
    container.prepend(indicator);
    let initialized = false;
    const sync = (forceInstant = false) => {
      const active = container.querySelector(activeSelector);
      if (!active || active.offsetWidth === 0) {
        indicator.style.opacity = '0';
        return;
      }
      const instant = forceInstant || !initialized || lastInputWasKeyboard || isReducedMotion();
      indicator.dataset.instant = instant ? 'true' : 'false';
      const prevLeft = indicator.dataset.lastLeft;
      const nextLeft = String(active.offsetLeft);
      indicator.style.width = active.offsetWidth + 'px';
      indicator.style.transform = 'translate3d(' + active.offsetLeft + 'px, 0, 0)';
      indicator.style.opacity = '1';
      if (!instant && prevLeft !== undefined && prevLeft !== nextLeft) {
        indicator.classList.remove('is-stretching');
        void indicator.offsetWidth;
        indicator.classList.add('is-stretching');
      }
      indicator.dataset.lastLeft = nextLeft;
      container.dataset.segReady = 'true';
      if (onSync) onSync(active);
      if (instant) {
        requestAnimationFrame(() => {
          indicator.dataset.instant = 'false';
        });
      }
      initialized = true;
    };
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => sync(true));
      ro.observe(container);
    }
    return sync;
  }

  let spotlightBarInitialized = false;
  function syncTopbarBeam(activeTab) {
    const topbar = $('.topbar');
    if (!topbar || !activeTab) return;
    const barRect = topbar.getBoundingClientRect();
    const tabRect = activeTab.getBoundingClientRect();
    const beamX = tabRect.left - barRect.left + tabRect.width / 2;
    topbar.style.setProperty('--mood-beam-x', beamX.toFixed(1) + 'px');
    const spotBar = $('.topbar-spotlight-bar');
    if (spotBar && tabRect.width > 0) {
      const instant = !spotlightBarInitialized || lastInputWasKeyboard || isReducedMotion();
      spotBar.dataset.instant = instant ? 'true' : 'false';
      const barWidth = Math.max(24, tabRect.width - 8);
      const barLeft = tabRect.left - barRect.left + (tabRect.width - barWidth) / 2;
      spotBar.style.width = barWidth.toFixed(1) + 'px';
      spotBar.style.transform = 'translate3d(' + barLeft.toFixed(1) + 'px, 0, 0)';
      spotBar.style.opacity = '1';
      if (instant) {
        requestAnimationFrame(() => { spotBar.dataset.instant = 'false'; });
      }
      spotlightBarInitialized = true;
    }
  }

  let updateNavSeg = () => {};
  let updateThemeSeg = () => {};
  let updateViewSeg = () => {};

  document.documentElement.dataset.page = 'query';
  applyTheme(loadSavedTheme(), false);
  if ($('#version')) $('#version').textContent = 'V' + FARE_DATA.meta.version;
  $('#source-date').textContent = FARE_DATA.meta.checkedOn;
  $('#distance').value = state.distance;
  $('#sort').value = state.sort;
  const initModeRadio = document.querySelector('input[name="mode"][value="' + state.mode + '"]'); if (initModeRadio) initModeRadio.checked = true;
  renderCities();
  renderGroups();
  renderResults({ animateRows: true });
  renderSources();
  updateNavSeg = setupSegIndicator($('.topbar nav'), '.nav.active', 'primary', syncTopbarBeam);
  if ($('.theme-switch')) updateThemeSeg = setupSegIndicator($('.theme-switch'), '.theme-tab.active', 'soft');
  updateViewSeg = setupSegIndicator($('[data-seg-group="view"]'), '.view-tab.active', 'soft');
  updateNavSeg(true);
  updateThemeSeg(true);
  updateViewSeg(true);


  // S2.4+: Sliding Row Hover Highlight across tables
  (function initSlidingRowHover() {
    if (typeof window.matchMedia !== 'function' || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    document.querySelectorAll('.table-scroll').forEach(wrap => {
      const table = wrap.querySelector('table');
      const tbody = table && table.querySelector('tbody');
      if (!table || !tbody) return;
      const pill = document.createElement('span');
      pill.className = 'row-hover-pill';
      pill.setAttribute('aria-hidden', 'true');
      pill.dataset.instant = 'true';
      wrap.prepend(pill);
      wrap.dataset.rowHoverReady = 'true';

      let visible = false;
      let activeRow = null;

      const hide = () => {
        visible = false;
        activeRow = null;
        pill.style.opacity = '0';
      };

      const positionTo = (tr, forceInstant = false) => {
        if (!tr || !tr.isConnected || isReducedMotion()) {
          hide();
          return;
        }
        const wrapRect = wrap.getBoundingClientRect();
        const rowRect = tr.getBoundingClientRect();
        if (rowRect.height <= 0) {
          hide();
          return;
        }
        const top = rowRect.top - wrapRect.top + wrap.scrollTop;
        const width = Math.max(wrap.clientWidth, table.offsetWidth);
        const instant = forceInstant || !visible;
        pill.dataset.instant = instant ? 'true' : 'false';
        pill.style.width = width.toFixed(1) + 'px';
        pill.style.height = rowRect.height.toFixed(1) + 'px';
        pill.style.transform = 'translate3d(0, ' + top.toFixed(1) + 'px, 0)';
        if (instant) {
          void pill.offsetWidth;
          pill.dataset.instant = 'false';
        }
        pill.style.opacity = '1';
        visible = true;
        activeRow = tr;
      };

      tbody.addEventListener('pointerover', event => {
        const tr = event.target && event.target.closest ? event.target.closest('tr') : null;
        if (!tr || !tbody.contains(tr) || tr === activeRow) return;
        positionTo(tr, false);
      }, { passive: true });

      tbody.addEventListener('pointerleave', hide, { passive: true });
      wrap.addEventListener('pointerleave', hide, { passive: true });

      if (typeof MutationObserver === 'function') {
        const mo = new MutationObserver(() => {
          if (activeRow && !activeRow.isConnected) hide();
        });
        mo.observe(tbody, { childList: true });
      }
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(() => {
          if (visible && activeRow && activeRow.isConnected) positionTo(activeRow, true);
        });
        ro.observe(wrap);
      }
    });
  })();

  // TCB Style S2.5: Restrained Magnetic CTA
  (function initS25PointerEffects() {
    if (typeof window.matchMedia !== 'function' || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const cta = $('.primary-button');
    if (cta) {
      cta.addEventListener('pointermove', event => {
        if (isReducedMotion() || cta.disabled) return;
        const rect = cta.getBoundingClientRect();
        const dx = (event.clientX - (rect.left + rect.width / 2)) * 0.14;
        const dy = (event.clientY - (rect.top + rect.height / 2)) * 0.14;
        const clamp = v => Math.max(-4, Math.min(4, v));
        cta.dataset.magActive = 'true';
        cta.style.setProperty('--mag-x', clamp(dx).toFixed(2) + 'px');
        cta.style.setProperty('--mag-y', clamp(dy).toFixed(2) + 'px');
      }, { passive: true });
      cta.addEventListener('pointerleave', () => {
        cta.dataset.magActive = 'false';
        cta.style.setProperty('--mag-x', '0px');
        cta.style.setProperty('--mag-y', '0px');
      });
    }
  })();

  function matrixFareBounds() {
    const activeList = state.selected.size
      ? [...state.selected].map(id => byId.get(id)).filter(Boolean)
      : cities;
    const distCities = activeList.filter(c => c.pricing === 'distance' && Array.isArray(c.tiers) && c.tiers.length);
    if (!distCities.length) return { minBound: 2, maxBound: 10 };
    const minBound = Math.min(...distCities.map(c => c.tiers[0].fare));
    const maxCandidates = distCities.map(c => matrixMaxFare(c)).filter(v => Number.isFinite(v) && v > 0);
    const maxBound = maxCandidates.length ? Math.max(...maxCandidates) : Math.max(minBound, 10);
    return { minBound, maxBound: Math.max(minBound, maxBound) };
  }

  function syncMatrixBoundsToInputs() {
    const { minBound, maxBound } = matrixFareBounds();
    const clampedMin = Math.max(minBound, Math.min(maxBound, state.matrixMin));
    const clampedMax = Math.max(clampedMin, Math.min(maxBound, state.matrixMax));
    const maxStep = Math.max(1, clampedMax - clampedMin || 1);
    const clampedStep = Math.max(1, Math.min(maxStep, state.matrixStep));
    state.matrixMin = clampedMin;
    state.matrixMax = clampedMax;
    state.matrixStep = clampedStep;
    const minEl = $('#matrix-min'), maxEl = $('#matrix-max'), stepEl = $('#matrix-step');
    if (minEl) { minEl.value = String(clampedMin); minEl.placeholder = String(minBound); }
    if (maxEl) { maxEl.value = String(clampedMax); maxEl.placeholder = String(maxBound); }
    if (stepEl) { stepEl.value = String(clampedStep); }
  }

  function applyMatrixRange() {
    const { minBound, maxBound } = matrixFareBounds();
    let min = Number($('#matrix-min').value);
    let max = Number($('#matrix-max').value);
    let step = Number($('#matrix-step').value);
    if (!Number.isInteger(min) || min < 1) min = state.matrixMin;
    if (!Number.isInteger(max) || max < 1) max = state.matrixMax;
    if (!Number.isInteger(step) || step < 1) step = state.matrixStep;
    min = Math.max(minBound, Math.min(maxBound, min));
    max = Math.max(min, Math.min(maxBound, max));
    step = Math.max(1, Math.min(Math.max(1, max - min || 1), step));
    state.matrixMin = min;
    state.matrixMax = max;
    state.matrixStep = step;
    $('#matrix-min').value = String(min);
    $('#matrix-max').value = String(max);
    $('#matrix-step').value = String(step);
    if (state.matrixSort.key && state.matrixSort.key.startsWith('fare:')) {
      const sortedFare = Number(state.matrixSort.key.slice(5));
      if (!matrixFares().includes(sortedFare)) state.matrixSort = { key: null, dir: null };
    }
    renderResults();
  }

  ['#matrix-min', '#matrix-max', '#matrix-step', '#km-step'].forEach(selector => {
    const el = $(selector);
    if (!el) return;
    el.addEventListener('beforeinput', event => {
      if (event.data != null && !/^\d+$/.test(event.data)) event.preventDefault();
    });
    el.addEventListener('input', () => {
      const maxLen = selector === '#matrix-step' ? 2 : 3;
      const clean = String(el.value || '').replace(/\D+/g, '').replace(/^0+/, '').slice(0, maxLen);
      if (el.value !== clean) el.value = clean;
    });
    if (selector !== '#km-step') {
      el.addEventListener('change', applyMatrixRange);
    }
  });
  let updateScaleSeg = () => {};
  const scaleSegGroup = $('[data-seg-group="km-scale"]');
  if (scaleSegGroup) {
    updateScaleSeg = setupSegIndicator(scaleSegGroup, '.scale-tab.active', 'soft');
    updateScaleSeg(true);
  }
  function syncScaleTabs(instant = false) {
    document.querySelectorAll('[data-km-scale]').forEach(btn => {
      const active = btn.dataset.kmScale === state.kmScaleMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    updateScaleSeg(instant);
  }
  function applyChartOptions() {
    const step = Number($('#km-step').value);
    if (!Number.isFinite(step) || step < 1 || step > 500) {
      $('#km-step').value = String(state.kmStep);
      return;
    }
    state.kmStep = Math.round(step);
    $('#km-step').value = String(state.kmStep);
    state.dynamicColors = $('#dynamic-colors').checked;
    renderResults();
  }
  scaleSegGroup?.addEventListener('click', event => {
    const btn = event.target.closest('[data-km-scale]');
    if (!btn) return;
    const nextMode = btn.dataset.kmScale;
    if (nextMode === state.kmScaleMode) return;
    state.kmScaleMode = nextMode;
    syncScaleTabs(false);
    renderResults();
  });
  $('#km-step')?.addEventListener('change', applyChartOptions);
  $('#dynamic-colors')?.addEventListener('change', applyChartOptions);
  let activeThemeTransition = null;
  function applyTheme(theme, persist = false) {
    state.theme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = state.theme;
    document.documentElement.style.colorScheme = state.theme;
    $('meta[name="color-scheme"]').setAttribute('content', state.theme);
    if (persist) {
      try { localStorage.setItem(THEME_KEY, state.theme); } catch (error) { /* 存储不可用时仅保持当前会话 */ }
    }
    document.querySelectorAll('[data-theme-option]').forEach(button => {
      const active = button.dataset.themeOption === state.theme;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    updateThemeSeg(false);
    if (state.viewMode === 'chart') syncViewVisibility(state.distance.trim() === '', { animateChart: false });
  }

  function applyThemeWithWave(next, triggerEl) {
    const target = next === 'dark' ? 'dark' : 'light';
    if (target === state.theme) {
      applyTheme(target, true);
      return;
    }
    const canWave = typeof document.startViewTransition === 'function'
      && !isReducedMotion()
      && !lastInputWasKeyboard;
    if (!canWave) {
      applyTheme(target, true);
      return;
    }
    if (activeThemeTransition) {
      try { activeThemeTransition.skipTransition(); } catch (error) { /* ignore aborted transition */ }
      activeThemeTransition = null;
    }
    const rect = triggerEl ? triggerEl.getBoundingClientRect() : null;
    const x = rect ? rect.left + rect.width / 2 : Math.max(0, window.innerWidth - 40);
    const y = rect ? rect.top + rect.height / 2 : 28;
    const maxRadius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    document.documentElement.dataset.themeSwitching = 'true';
    let transition = null;
    try {
      transition = document.startViewTransition(() => {
        applyTheme(target, true);
      });
      activeThemeTransition = transition;
    } catch (error) {
      delete document.documentElement.dataset.themeSwitching;
      applyTheme(target, true);
      return;
    }
    transition.ready.then(() => {
      try {
        if (isSubtleMotion()) {
          document.documentElement.animate(
            { opacity: [0, 1] },
            { duration: 180, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' },
          );
        } else {
          document.documentElement.animate(
            { clipPath: ['circle(0px at ' + x + 'px ' + y + 'px)', 'circle(' + maxRadius + 'px at ' + x + 'px ' + y + 'px)'] },
            { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' },
          );
        }
      } catch (error) { /* ignore animation interruption */ }
    }).catch(() => {});
    transition.finished.catch(() => {}).finally(() => {
      if (activeThemeTransition === transition) {
        activeThemeTransition = null;
        delete document.documentElement.dataset.themeSwitching;
      }
    });
  }

  document.querySelectorAll('[data-theme-option]').forEach(button => {
    button.addEventListener('click', () => applyThemeWithWave(button.dataset.themeOption, button));
  });
  document.querySelectorAll('[data-view-mode]').forEach(button => button.addEventListener('click', () => {
    const nextMode = button.dataset.viewMode;
    const changed = nextMode !== state.viewMode;
    state.viewMode = nextMode;
    syncViewVisibility(state.distance.trim() === '', { animateChart: true, transitionView: changed });
    updateViewSeg(false);
  }));

  $('#distance').addEventListener('input', event => {
    state.distance = event.target.value;
    renderResults();
  });
  $('#query-form').addEventListener('submit', event => {
    event.preventDefault();
    renderResults();
    if (parseDistance(state.distance).error) $('#distance').focus();
    else if (window.innerWidth <= 720) $('.results').scrollIntoView({ block: 'start' });
  });
  document.querySelectorAll('input[name="mode"]').forEach(input => input.addEventListener('change', () => {
    state.mode = input.value;
    if (state.mode === 'single') state.selected = new Set([...state.selected].slice(0, 1));
    renderCities();
    renderResults();
  }));
  $('#city-list').addEventListener('change', event => {
    const input = event.target;
    if (!byId.has(input.value)) return;
    if (state.mode === 'single') state.selected = new Set([input.value]);
    else if (input.checked) state.selected.add(input.value);
    else state.selected.delete(input.value);
    $('#selected-count').textContent = '已选 ' + state.selected.size + ' 城';
    renderResults();
  });
  $('#city-search').addEventListener('input', renderCities);
  $('#select-all').addEventListener('click', () => {
    visibleCities().forEach(city => state.selected.add(city.id));
    renderCities();
    renderResults({ animateRows: true });
    triggerFlash($('#selected-count'));
  });
  $('#clear-selection').addEventListener('click', () => {
    const previous = new Set(state.selected);
    if (!previous.size) return;
    state.selected.clear();
    renderCities();
    renderResults({ animateRows: true });
    triggerFlash($('#selected-count'));
    showToast('已清空 ' + previous.size + ' 座已选城市', {
      duration: 3000,
      undo: () => {
        state.selected = new Set(previous);
        renderCities();
        renderResults({ animateRows: true });
        triggerFlash($('#selected-count'));
      }
    });
  });
  $('#allow-overflow').addEventListener('change', event => {
    state.allowOverflow = Boolean(event.target.checked);
    renderResults({ animateRows: true });
  });
  $('#sort').addEventListener('change', event => {
    state.sort = event.target.value;
    state.sortDir = 'asc';
    runWithFlip($('#fare-rows'), () => renderResults());
  });
  $('#fare-table thead').addEventListener('click', event => {
    const matrixBtn = event.target.closest('[data-matrix-sort]');
    if (matrixBtn) {
      const key = matrixBtn.dataset.matrixSort;
      const cur = state.matrixSort;
      if (cur.key !== key) {
        state.matrixSort = { key, dir: key === 'city' ? 'asc' : 'desc' };
      } else if (key === 'city') {
        state.matrixSort = cur.dir === 'asc' ? { key, dir: 'desc' } : { key: null, dir: null };
      } else {
        state.matrixSort = cur.dir === 'desc' ? { key, dir: 'asc' } : { key: null, dir: null };
      }
      runWithFlip($('#fare-rows'), () => renderResults());
      return;
    }
    const fareBtn = event.target.closest('[data-fare-sort]');
    if (fareBtn) {
      const key = fareBtn.dataset.fareSort;
      if (state.sort === key) {
        state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.sort = key;
        state.sortDir = 'asc';
        $('#sort').value = key;
      }
      runWithFlip($('#fare-rows'), () => renderResults());
    }
  });
  document.addEventListener('click', event => {
    const detail = event.target.closest('[data-detail]');
    if (detail) {
      state.detail = detail.dataset.detail;
      renderDetail(true);
    }
    const source = event.target.closest('[data-source]');
    if (source) openSource(source.dataset.source);
  });
  document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => {
    const sources = button.dataset.view === 'sources';
    const prevSources = document.documentElement.dataset.page === 'sources';
    document.documentElement.dataset.page = sources ? 'sources' : 'query';
    $('#query-view').hidden = sources;
    $('#sources-view').hidden = !sources;
    if (sources !== prevSources) {
      const targetPanel = sources ? $('#sources-view') : $('#query-view');
      replayClass(targetPanel, sources ? 'is-entering-right' : 'is-entering-left');
      if (sources) applyRowWave($('#source-rows'));
    }
    document.querySelectorAll('[data-view]').forEach(tab => {
      const active = tab === button;
      tab.classList.toggle('active', active);
      if (active) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
    updateNavSeg(false);
  }));
  $('#source-search').addEventListener('input', renderSources);
  $('#export-csv').addEventListener('click', () => {
    if (!rows.length) return;
    const km = parseDistance(state.distance).km;
    const csv = toCsv(rows, km, FARE_DATA.meta.checkedOn);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = '里程票价对比-' + km + '公里.csv';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // === S9: D09 Native Popover Quick-View (Rule Summary + Tier Strip + Independent Lines) ===
  function openRulePopover(cityId) {
    const city = byId.get(cityId);
    const pop = $('#rule-popover');
    if (!city || !pop) return;
    const openYear = city.opened ? String(city.opened).slice(0, 4) + '年开通' : '';
    const src = city.sources && city.sources[0];
    const srcHtml = src && src.url
      ? '<a class="rule-pop-link" href="' + escapeHtml(src.url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(sourceText(src) || '官方来源') + ' ↗</a>'
      : '';
    const indepHtml = city.independentLines ? renderIndependentLines(city.independentLines) : '';
    pop.innerHTML = `
      <div class="rule-pop-head">
        <div class="rule-pop-title-wrap">
          <h3 class="rule-pop-title">${escapeHtml(city.name)}</h3>
          ${openYear ? '<span class="city-open-pill">' + escapeHtml(openYear) + '</span>' : ''}
          ${city.effective ? '<span class="rule-pop-eff">生效 ' + escapeHtml(city.effective) + '</span>' : ''}
        </div>
        <button type="button" class="rule-pop-close" data-pop-close aria-label="关闭速览">✕</button>
      </div>
      <div class="rule-pop-body">
        ${renderRuleTierStrip(city)}
        <p class="rule-pop-text">${escapeHtml(city.rule)}</p>
        ${indepHtml}
      </div>
      ${srcHtml ? '<div class="rule-pop-foot">' + srcHtml + '</div>' : ''}
    `;
    if (typeof pop.showPopover === 'function') {
      try { pop.showPopover(); } catch { pop.hidden = false; }
    } else {
      pop.hidden = false;
    }
  }

  $('#fare-rows')?.addEventListener('click', event => {
    const qBtn = event.target.closest('[data-quick-rule]');
    if (qBtn) {
      openRulePopover(qBtn.dataset.quickRule);
      return;
    }
    const dBtn = event.target.closest('[data-detail]');
    if (dBtn && window.innerWidth <= 720) {
      openRulePopover(dBtn.dataset.detail);
    }
  });

  $('#rule-popover')?.addEventListener('click', event => {
    if (event.target.closest('[data-pop-close]')) {
      const pop = $('#rule-popover');
      if (typeof pop.hidePopover === 'function') {
        try { pop.hidePopover(); } catch { pop.hidden = true; }
      } else {
        pop.hidden = true;
      }
    }
  });

  // === S9: D06 City List Collapse Toggle ===
  $('#city-list-toggle')?.addEventListener('click', () => {
    const prevCount = document.querySelectorAll('#city-list .city-option').length;
    state.cityListExpanded = !state.cityListExpanded;
    renderCities(state.cityListExpanded ? prevCount : -1);
  });
  let lastMobileBucket = window.innerWidth <= 720;
  window.addEventListener('resize', () => {
    const nowMobile = window.innerWidth <= 720;
    if (nowMobile !== lastMobileBucket) {
      lastMobileBucket = nowMobile;
      syncChartMetrics();
      resetChartCtrl();
      renderCities();
      if (state.viewMode === 'chart') renderResults({ animateChart: false });
    }
  }, { passive: true });

  // === S10: Strict 3-Digit Positive Integer Input + Mileage Search History + Clear Button ===
  const DIST_HIST_KEY = 'metro-fare.distanceHistory';
  function loadDistHistory() {
    try {
      const raw = JSON.parse(localStorage.getItem(DIST_HIST_KEY) || '[]');
      return Array.isArray(raw) ? raw.filter(v => /^[1-9]\d{0,2}$/.test(String(v))).map(String).slice(0, 8) : [];
    } catch { return []; }
  }
  function saveDistHistory(list) {
    try { localStorage.setItem(DIST_HIST_KEY, JSON.stringify(list.slice(0, 8))); } catch {}
  }
  function pushDistHistory(kmStr) {
    const clean = String(kmStr || '').trim();
    if (!/^[1-9]\d{0,2}$/.test(clean)) return;
    const parsed = parseDistance(clean);
    if (parsed.error) return;
    const next = [clean, ...loadDistHistory().filter(v => v !== clean)].slice(0, 8);
    saveDistHistory(next);
    renderDistHistory();
  }
  function renderDistHistory() {
    const box = $('#distance-history');
    if (!box) return;
    const list = loadDistHistory();
    if (!list.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    const cur = state.distance.trim();
    box.hidden = false;
    box.innerHTML = '<div class="history-chips">'
      + list.map(km => '<button type="button" class="preset-chip' + (km === cur ? ' active' : '') + '" data-km="' + km + '">' + km + ' km</button>').join('')
      + '</div><button type="button" class="history-clear-btn" data-clear-history>清除历史</button>';
  }

  function sanitizePositiveInt3(raw) {
    return String(raw || '').replace(/\D+/g, '').replace(/^0+/, '').slice(0, 3);
  }

  const distInput = $('#distance');
  if (distInput) {
    distInput.addEventListener('beforeinput', event => {
      if (event.data != null && !/^\d+$/.test(event.data)) {
        event.preventDefault();
      }
    });
    distInput.addEventListener('input', () => {
      const clean = sanitizePositiveInt3(distInput.value);
      if (distInput.value !== clean) distInput.value = clean;
      state.distance = clean;
      renderDistHistory();
    });
  }

  $('#query-form')?.addEventListener('submit', () => {
    if (distInput) {
      const clean = sanitizePositiveInt3(distInput.value);
      distInput.value = clean;
      state.distance = clean;
      if (clean) pushDistHistory(clean);
    }
  });

  $('#distance-clear')?.addEventListener('click', () => {
    if (distInput) distInput.value = '';
    state.distance = '';
    renderDistHistory();
    renderResults({ animateRows: true });
    triggerFlash($('#results-title'));
    distInput?.focus();
  });

  $('#distance-history')?.addEventListener('click', event => {
    if (event.target.closest('[data-clear-history]')) {
      saveDistHistory([]);
      renderDistHistory();
      return;
    }
    const btn = event.target.closest('.preset-chip[data-km]');
    if (!btn) return;
    const km = btn.dataset.km;
    if (distInput) distInput.value = km;
    state.distance = km;
    pushDistHistory(km);
    renderResults({ animateRows: true });
    triggerFlash($('#results-title'));
  });
  renderDistHistory();

  // === S9: D08 Back-to-Top Capsule ===
  $('#back-to-top')?.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: isReducedMotion() ? 'auto' : 'smooth' });
  });


  // === Mobile Collapsible Controls & Settings Panels (Smooth Accordion + Rotating Chevron) ===
  $('#toggle-controls-btn')?.addEventListener('click', () => {
    const aside = $('.controls');
    const body = $('#controls-collapse-body');
    const btn = $('#toggle-controls-btn');
    if (!aside || !body || !btn) return;
    const collapsed = aside.classList.toggle('is-collapsed');
    body.classList.toggle('is-collapsed', collapsed);
    btn.classList.toggle('is-collapsed', collapsed);
    const lbl = btn.querySelector('.btn-label');
    if (lbl) lbl.textContent = collapsed ? '展开' : '收起';
    btn.setAttribute('aria-expanded', String(!collapsed));
  });
  $('#toggle-settings-btn')?.addEventListener('click', () => {
    const body = $('#settings-collapse-body');
    const btn = $('#toggle-settings-btn');
    if (!body || !btn) return;
    const collapsed = body.classList.toggle('is-collapsed');
    btn.classList.toggle('is-collapsed', collapsed);
    btn.setAttribute('aria-expanded', String(!collapsed));
  });

  $('#quick-pick-cities')?.addEventListener('click', () => {
    const names = new Set(['北京', '上海', '广州', '深圳', '杭州', '成都']);
    cities.filter(c => names.has(c.name)).forEach(c => state.selected.add(c.id));
    renderCities();
    renderResults({ animateRows: true });
    triggerFlash($('#selected-count'));
  });


  // === S11: TCB Single-Icon Theme Toggle Button ===
  $('#theme-toggle')?.addEventListener('click', event => {
    const next = state.theme === 'dark' ? 'light' : 'dark';
    applyThemeWithWave(next, event.currentTarget);
  });


  const modeToggleBtn = $('#mode-toggle');
  if (modeToggleBtn) {
    const syncModeToggle = () => {
      const isMulti = state.mode === 'multiple';
      modeToggleBtn.textContent = isMulti ? '多城' : '单城';
      modeToggleBtn.classList.toggle('is-active', isMulti);
      modeToggleBtn.setAttribute('aria-pressed', String(isMulti));
    };
    syncModeToggle();
    modeToggleBtn.addEventListener('click', () => {
      state.mode = state.mode === 'multiple' ? 'single' : 'multiple';
      syncModeToggle();
      if (state.mode === 'single' && state.selected.size > 1) {
        state.selected = new Set([[...state.selected][0]]);
      }
      renderCities();
      renderResults({ animateRows: true });
    });
  }

})();
