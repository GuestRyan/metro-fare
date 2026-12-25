(() => {
  'use strict';
  const { parseDistance, calculate, compare, interval, toCsv } = FareEngine;
  const $ = selector => document.querySelector(selector);
  const cities = [
    ...FARE_DATA.cities.filter(city => city.name !== '天津'),
    ...FARE_DATA.cities.filter(city => city.name === '天津'),
  ];
  const byId = new Map(cities.map(city => [city.id, city]));
  const state = {
    selected: new Set(), mode: 'multiple', distance: '', sort: 'fare', detail: null,
    matrixMin: 2, matrixMax: 10, matrixStep: 1, viewMode: 'table', theme: 'dark',
    kmScaleMode: 'proportional', kmStep: 10, maxSeries: 10, dynamicColors: false,
  };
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
    if (city.pricing === 'stations') return city.original?.networkMaxFare ?? null;
    if (city.capFare != null) return city.capFare;
    const tiers = city.tiers || [];
    return tiers.length ? tiers[tiers.length - 1].fare : (city.original?.networkMaxFare ?? null);
  }

  function matrixKm(city, fare) {
    if (city.pricing === 'stations') return null;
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
    if (city.capFare === fare) extra = '<sup class="matrix-cap">封顶</sup>';
    else if (next && next.km > value.km && (max == null || fare < max)) {
      extra = '<sup class="matrix-inc">+' + (next.km - value.km) + '</sup>';
    }
    return '<span class="matrix-km">' + value.km + '</span><span class="matrix-unit">km</span>' + extra;
  }

  function matrixHeader() {
    return '<tr><th class="matrix-city">城市</th>'
      + matrixFares().map(fare => '<th>' + fare + ' 元</th>').join('')
      + '<th>最高票价</th><th class="matrix-rule">规则要点</th></tr>';
  }

  function matrixRows() {
    const list = state.selected.size
      ? [...state.selected].map(id => byId.get(id)).filter(Boolean)
      : cities;
    return list.map(city => {
      const stationTag = city.pricing === 'stations' ? '<span class="matrix-tag">站数计价</span>' : '';
      const cells = matrixFares().map(fare => '<td>' + matrixCell(city, fare) + '</td>').join('');
      const max = matrixMaxFare(city);
      const maxText = max == null ? '–' : max + '<span class="matrix-unit"> 元</span>';
      return '<tr class="matrix-row"><td class="matrix-city">' + escapeHtml(city.name) + stationTag + '</td>'
        + cells + '<td class="matrix-max">' + maxText + '</td>'
        + '<td class="matrix-rule">' + escapeHtml(city.rule) + '</td></tr>';
    }).join('') || '<tr><td colspan="' + (matrixFares().length + 3) + '">无匹配城市</td></tr>';
  }

  function fareHeader() {
    return '<tr><th scope="col">城市</th>'
      + '<th scope="col">测算票价（元）</th>'
      + '<th scope="col">与最低价相差（元）</th>'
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
        name: city.name, color: activeColors()[index % activeColors().length],
        points: fares.map(fare => {
          const value = matrixKm(city, fare);
          return value ? { x: fare, y: value.km } : null;
        }).filter(Boolean),
      }));
      return { mode: 'matrix', xLabel: '票价（元）', yLabel: '可乘里程（公里）', series, skipped, stations, empty: !series.length, kmScaleMode: state.kmScaleMode, kmStep: state.kmStep };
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
      name: city.name, color: activeColors()[index % activeColors().length],
      points: xValues.map(x => {
        const result = calculate(city, String(x));
        return result.kind === 'fare' ? { x, y: result.fare } : null;
      }).filter(Boolean),
    }));
    return { mode: 'fare', xLabel: '里程（公里）', yLabel: '票价（元）', series, skipped, stations, empty: !series.length, kmScaleMode: state.kmScaleMode, kmStep: state.kmStep };
  }

  function renderChart(matrixMode) {
    const data = buildChartData(matrixMode);
    const allPoints = data.series.flatMap(series => series.points);
    if (data.empty || !allPoints.length) {
      $('#chart-view').innerHTML = '<p class="chart-note">所选城市不支持折线图（天津按站数计价，无法按里程换算）。</p>';
      return;
    }
    const width = 900, height = 420;
    const box = { left: 72, right: 22, top: 26, bottom: 58 };
    const plotW = width - box.left - box.right;
    const plotH = height - box.top - box.bottom;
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
    const sx = x => box.left + (x - xMin) / (xMax - xMin) * plotW;
    const sy = y => box.top + plotH - y / yMax * plotH;
    let svg = '<svg class="chart-svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="折线图">';
    yTicks.forEach(y => {
      const py = sy(y);
      svg += '<line class="chart-grid" x1="' + box.left + '" y1="' + py + '" x2="' + (width - box.right) + '" y2="' + py + '"/>';
      svg += '<text class="chart-label" x="' + (box.left - 10) + '" y="' + (py + 4) + '" text-anchor="end">' + Math.round(y) + '</text>';
    });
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
    xTicks.forEach(x => {
      const px = sx(x);
      svg += '<line class="chart-grid" x1="' + px + '" y1="' + box.top + '" x2="' + px + '" y2="' + (box.top + plotH) + '"/>';
      const xLabel = Number.isInteger(x) ? String(x) : String(Math.round(x * 100) / 100);
      svg += '<text class="chart-label" x="' + px + '" y="' + (box.top + plotH + 20) + '" text-anchor="middle">' + xLabel + '</text>';
    });
    svg += '<line class="chart-axis" x1="' + box.left + '" y1="' + (box.top + plotH) + '" x2="' + (width - box.right) + '" y2="' + (box.top + plotH) + '"/>';
    svg += '<line class="chart-axis" x1="' + box.left + '" y1="' + box.top + '" x2="' + box.left + '" y2="' + (box.top + plotH) + '"/>';
    svg += '<text class="chart-label" x="' + (width - box.right) + '" y="' + (height - 10) + '" text-anchor="end">' + data.xLabel + '</text>';
    svg += '<text class="chart-label" transform="translate(16,' + (box.top + plotH / 2) + ') rotate(-90)" text-anchor="middle">' + data.yLabel + '</text>';
    data.series.forEach((series, seriesIndex) => {
      const points = series.points.map(p => sx(p.x).toFixed(1) + ',' + sy(p.y).toFixed(1)).join(' ');
      svg += '<polyline class="chart-line" data-series="' + seriesIndex + '" fill="none" stroke="' + series.color + '" stroke-width="2" stroke-linejoin="round" points="' + points + '"/>';
      series.points.forEach(p => {
        svg += '<circle class="chart-dot" data-series="' + seriesIndex + '" data-x="' + p.x + '" data-y="' + p.y + '" cx="' + sx(p.x).toFixed(1) + '" cy="' + sy(p.y).toFixed(1) + '" r="3.5" fill="' + series.color + '"/>';
      });
    });
    svg += '<line class="chart-crosshair" id="chart-crosshair" visibility="hidden" x1="' + box.left + '" y1="' + box.top + '" x2="' + box.left + '" y2="' + (box.top + plotH) + '"/>';
    svg += '<line class="chart-crosshair" id="chart-crosshair-y" visibility="hidden" x1="' + box.left + '" y1="' + box.top + '" x2="' + (width - box.right) + '" y2="' + box.top + '"/>';
    svg += '<g id="chart-crosshair-dots"></g>';
    svg += '<rect class="chart-hitbox" x="' + box.left + '" y="' + box.top + '" width="' + plotW + '" height="' + plotH + '" fill="transparent"/>';
    svg += '</svg>';
    const legend = data.series.map((series, index) =>
      '<span class="chart-legend-item" data-series="' + index + '"><i class="chart-swatch" style="background:' + series.color + '"></i>'
      + escapeHtml(series.name) + '</span>').join('');
    const notes = [];
    if (data.stations.length) notes.push('未绘制：' + data.stations.join('、') + '（按站数计价，不能按里程换算）');
    if (data.skipped > 0) notes.push('仅绘制前 ' + chartSeriesLimit() + ' 座城市，其余 ' + data.skipped + ' 座请用表格查看');
    let stepNote = data.mode === 'matrix' ? '；票价刻度 ' + state.matrixStep + ' 元' : '';
    if (data.mode === 'fare' || state.kmScaleMode === 'absolute') {
      stepNote += state.kmScaleMode === 'absolute'
        ? '；里程轴为数值刻度（间隔 ' + state.kmStep + ' 公里）' : '；里程轴为比例刻度';
    }
    $('#chart-view').innerHTML = '<p class="chart-summary">'
      + escapeHtml(data.xLabel) + ' → ' + escapeHtml(data.yLabel)
      + '，共 ' + data.series.length + ' 条曲线' + stepNote + '。</p>' + svg
      + '<div class="chart-legend">' + legend + '</div>'
      + (notes.length ? '<p class="chart-note">' + notes.map(escapeHtml).join('；') + '</p>' : '');
    const chartEl = $('#chart-view');
    const svgEl = chartEl.querySelector('.chart-svg');
    const hitbox = svgEl.querySelector('.chart-hitbox');
    const crosshair = svgEl.querySelector('#chart-crosshair');
    const crosshairY = svgEl.querySelector('#chart-crosshair-y');
    const dotsGroup = svgEl.querySelector('#chart-crosshair-dots');
    const tooltip = document.createElement('div');
    tooltip.className = 'chart-tooltip';
    tooltip.hidden = true;
    chartEl.appendChild(tooltip);
    const allXs = [...new Set(data.series.flatMap(series => series.points.map(p => p.x)))].sort((a, b) => a - b);
    const fmtNum = n => Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
    hitbox.addEventListener('mousemove', event => {
      const rect = svgEl.getBoundingClientRect();
      const vx = (event.clientX - rect.left) * width / rect.width;
      const vxData = xMin + (vx - box.left) / plotW * (xMax - xMin);
      let nearest = allXs[0];
      let best = Infinity;
      allXs.forEach(x => {
        const delta = Math.abs(x - vxData);
        if (delta < best) { best = delta; nearest = x; }
      });
      const px = sx(nearest).toFixed(1);
      crosshair.setAttribute('x1', px);
      crosshair.setAttribute('x2', px);
      crosshair.setAttribute('visibility', 'visible');
      const lines = [data.xLabel + '=' + fmtNum(nearest)];
      let dots = '';
      let hoveredIndex = -1;
      let hoveredPoint = null;
      let bestPoint = Infinity;
      const rectForHit = {left: rect.left, top: rect.top, width: rect.width, height: rect.height};
      data.series.forEach((series, seriesIndex) => {
        const point = series.points.find(p => Math.abs(p.x - nearest) < 1e-6);
        if (!point) return;
        const cx = sx(point.x);
        const cy = sy(point.y);
        dots += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="5" fill="' + series.color + '" stroke="' + (state.theme === 'dark' ? '#12161d' : '#fff') + '" stroke-width="2"/>';
        const screenX = rectForHit.left + cx * rectForHit.width / width;
        const screenY = rectForHit.top + cy * rectForHit.height / height;
        const distance = Math.hypot(event.clientX - screenX, event.clientY - screenY);
        if (distance < bestPoint) { bestPoint = distance; hoveredIndex = seriesIndex; hoveredPoint = point; }
        lines.push(series.name + '：' + fmtNum(point.y));
      });
      if (hoveredPoint) {
        const hy = sy(hoveredPoint.y).toFixed(1);
        crosshairY.setAttribute('y1', hy);
        crosshairY.setAttribute('y2', hy);
        crosshairY.setAttribute('visibility', 'visible');
        lines.splice(1, 0, '悬停：' + data.series[hoveredIndex].name + '（' + fmtNum(hoveredPoint.x) + ', ' + fmtNum(hoveredPoint.y) + '）');
        svgEl.classList.add('chart-hovering');
        svgEl.querySelectorAll('.chart-line').forEach(line => {
          line.classList.toggle('chart-line-active', Number(line.dataset.series) === hoveredIndex);
        });
        chartEl.querySelectorAll('.chart-legend-item').forEach(item => {
          item.classList.toggle('chart-legend-active', Number(item.dataset.series) === hoveredIndex);
        });
      } else {
        crosshairY.setAttribute('visibility', 'hidden');
        svgEl.classList.remove('chart-hovering');
        svgEl.querySelectorAll('.chart-line').forEach(line => line.classList.remove('chart-line-active'));
        chartEl.querySelectorAll('.chart-legend-item').forEach(item => item.classList.remove('chart-legend-active'));
      }
      dotsGroup.innerHTML = dots;
      tooltip.textContent = lines.join('\n');
      const area = chartEl.getBoundingClientRect();
      tooltip.style.left = Math.max(0, Math.min(event.clientX - area.left + 12, area.width - 150)) + 'px';
      tooltip.style.top = Math.max(0, event.clientY - area.top - 8) + 'px';
      tooltip.hidden = false;
    });
    hitbox.addEventListener('mouseleave', () => {
      crosshair.setAttribute('visibility', 'hidden');
      crosshairY.setAttribute('visibility', 'hidden');
      svgEl.classList.remove('chart-hovering');
      svgEl.querySelectorAll('.chart-line').forEach(line => line.classList.remove('chart-line-active'));
      chartEl.querySelectorAll('.chart-legend-item').forEach(item => item.classList.remove('chart-legend-active'));
      dotsGroup.innerHTML = '';
      tooltip.hidden = true;
    });
  }

  function syncViewVisibility(matrixMode) {
    const tableArea = $('#fare-table').closest('.table-scroll');
    const tableVisible = !tableArea.hidden;
    $('#view-switch').hidden = !tableVisible;
    const chartMode = state.viewMode === 'chart' && tableVisible;
    $('#fare-table').hidden = chartMode;
    $('#chart-view').hidden = !chartMode;
    document.querySelectorAll('[data-view-mode]').forEach(button => {
      const active = button.dataset.viewMode === state.viewMode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    if (chartMode) renderChart(matrixMode);
  }

  function visibleCities() {
    // 支持空格/逗号分隔的多个关键词，一次筛出多座城市便于勾选对比。
    const terms = $('#city-search').value.trim().split(/[\s,，]+/).filter(Boolean);
    if (!terms.length) return cities;
    return cities.filter(city => terms.some(term => city.name.includes(term)));
  }

  function renderCities() {
    const list = visibleCities();
    const type = state.mode === 'single' ? 'radio' : 'checkbox';
    $('#city-list').innerHTML = list.map(city => 
      `<label class="city-option${city.name === '天津' ? ' station-city' : ''}">
        <input type="${type}" name="city" value="${escapeHtml(city.id)}"
          ${(state.selected.has(city.id) ? 'checked' : '')}>
        <span>${escapeHtml(city.name)}${city.name === '天津' ? '（站数计价）' : ''}</span>
      </label>`
    ).join('') || '<p>无匹配城市</p>';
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
      '<div class="group-item">'
      + '<span class="group-name" title="' + escapeHtml(group.name) + '">' + escapeHtml(group.name) + '</span>'
      + '<span class="group-size">' + group.cityIds.length + ' 城</span>'
      + '<button type="button" class="group-load" data-group-action="load" data-index="' + index + '">载入</button>'
      + '<button type="button" data-group-action="rename" data-index="' + index + '">重命名</button>'
      + '<button type="button" data-group-action="delete" data-index="' + index + '">删除</button>'
      + '</div>').join('') || '<p class="group-empty">暂无城市组，勾选城市后输入名称保存。</p>';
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
      renderResults();
    } else if (action === 'rename') {
      const name = window.prompt('重命名城市组', group.name);
      if (name && name.trim()) { group.name = name.trim(); saveGroups(groups); renderGroups(); }
    } else if (action === 'delete') {
      if (window.confirm('删除城市组「' + group.name + '」？')) {
        groups.splice(index, 1);
        saveGroups(groups);
        renderGroups();
      }
    }
  });

  function resultRow(row, lowest) {
    const hasFare = row.kind === 'fare';
    const isLowest = hasFare && row.fare === lowest;
    const fare = hasFare ? row.fare : '不适用';
    const difference = hasFare ? row.fare - lowest : '—';
    return `<tr class="${(isLowest ? 'cheapest' : '')}">
      <td>${escapeHtml(row.city.name)}</td>
      <td class="fare-number">${fare}</td>
      <td>${difference}</td>
      <td><button class="detail-button" data-detail="${escapeHtml(row.city.id)}">规则</button></td>
    </tr>`;
  }

  function renderResults() {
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
    $('#results-title').textContent = matrixMode ? '票价档—可乘里程对比'
      : showTutorial ? '使用方法' : parsed.error ? '票价查询' : parsed.km + ' 公里票价';
    rows = matrixMode || parsed.error || showTutorial
      ? []
      : compare([...state.selected].map(id => byId.get(id)), state.distance, state.sort);
    $('#export-csv').disabled = rows.length === 0;
    const empty = !showTutorial && !matrixMode && parsed.error ? '里程无效' : '';
    $('#empty-state').hidden = !empty;
    $('#empty-state').textContent = empty;
    const hideTableArea = showTutorial || Boolean(empty);
    const tableArea = $('#fare-table').closest('.table-scroll');
    $('#fare-table').hidden = hideTableArea;
    tableArea.hidden = hideTableArea;
    tableArea.classList.toggle('matrix-scroll', matrixMode);
    $('#matrix-note').hidden = !matrixMode;
    if (matrixMode) {
      $('.matrix-note-text').innerHTML = '未填写里程时，展示各城市 ' + state.matrixMin + '–' + state.matrixMax + ' 元票档对应的可乘里程上限，票价刻度默认 1 元、可自定义；选中的城市优先，未选择时展示全部城市。<sup class="matrix-inc">+N</sup> 表示再花 ' + state.matrixStep + ' 元增加的公里数，“–”表示该档不存在。';
    }
    $('#fare-table').classList.toggle('matrix-table', matrixMode);
    $('#fare-table thead tr').innerHTML = matrixMode ? matrixHeader() : fareHeader();
    const validRows = rows.filter(row => row.kind === 'fare');
    const lowest = validRows.length ? Math.min(...validRows.map(row => row.fare)) : null;
    $('#fare-rows').innerHTML = matrixMode ? matrixRows()
      : rows.map(row => resultRow(row, lowest)).join('');
    if (matrixMode) state.detail = null;
    else if (!state.selected.has(state.detail)) state.detail = rows[0]?.city.id;
    renderDetail();
    syncViewVisibility(matrixMode);
  }

  function renderDetail() {
    const city = byId.get(state.detail);
    $('#rule-detail').hidden = !city || rows.length === 0;
    if (!city || !rows.length) return;
    const result = calculate(city, state.distance);
    const tiers = city.tiers.map(tier => {
      const active = result.kind === 'fare' && result.fare === tier.fare;
      return '<span class="tier ' + (active ? 'active' : '') + '"><strong>'
        + tier.fare + ' 元</strong>≤ ' + tier.upTo + ' 公里</span>';
    });
    if (city.pricing === 'distance') {
      let continuation = '';
      if (city.capFare != null) continuation = city.capFare + ' 元封顶';
      else if (city.stepKm) continuation = '后续每 ' + city.stepKm + ' 公里加 1 元';
      if (continuation) {
        tiers.push('<span class="tier ' + (result.extended ? 'active' : '') + '">' + continuation + '</span>');
      }
    }
    $('#rule-detail').innerHTML = `<div class="rule-heading">
      <h3 id="rule-title">${escapeHtml(city.name)}计价规则</h3>
      <button class="detail-button" data-source="${escapeHtml(city.id)}">来源详情</button>
    </div>
    <p class="rule-description">${escapeHtml(interval(result))}</p>
    <p>${escapeHtml(city.rule)}</p>
    <div class="tier-list">${tiers.join('')}</div>`;
  }

  function sourceText(source) {
    return escapeHtml(source.type || source.title || '');
  }

  function renderSources() {
    const term = $('#source-search').value.trim().toLowerCase();
    const matches = cities.filter(city => {
      const fields = [city.name, ...city.sources.flatMap(source => [source.title, source.type])];
      return fields.some(value => String(value ?? '').toLowerCase().includes(term));
    });
    $('#source-rows').innerHTML = matches.map(city => `<tr>
      <td>${escapeHtml(city.name)}</td>
      <td>${escapeHtml(city.rule)}</td>
      <td>${escapeHtml(city.original.effective)}</td>
      <td>${city.sources.map(sourceText).join('<br>')}
        <button class="detail-button" data-source="${escapeHtml(city.id)}">详情</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="4">无匹配记录</td></tr>';
  }

  function openSource(id) {
    const city = byId.get(id);
    if (!city) return;
    $('#dialog-title').textContent = city.name + '数据来源';
    $('#dialog-body').innerHTML = `<dl class="source-fields">
      <dt>计价规则</dt><dd>${escapeHtml(city.rule)}</dd>
      <dt>规则生效</dt><dd>${escapeHtml(city.original.effective)}</dd>
      <dt>备注</dt><dd>${escapeHtml(city.scope)}</dd>
      <dt>来源</dt><dd>${city.sources.map(sourceText).join('<br>')}</dd>
    </dl>`;
    $('#source-dialog').showModal();
  }

  applyTheme(state.theme);
  $('#version').textContent = 'V' + FARE_DATA.meta.version;
  $('#source-date').textContent = '整理日期：' + FARE_DATA.meta.checkedOn;
  $('#distance').value = state.distance;
  $('#sort').value = state.sort;
  document.querySelector('input[name="mode"][value="' + state.mode + '"]').checked = true;
  renderCities();
  renderGroups();
  renderResults();
  renderSources();

  function applyMatrixRange() {
    const min = Number($('#matrix-min').value);
    const max = Number($('#matrix-max').value);
    const validMin = Number.isInteger(min) && min >= MATRIX_MIN && min <= MATRIX_MAX;
    const validMax = Number.isInteger(max) && max >= MATRIX_MIN && max <= MATRIX_MAX;
    const step = Number($('#matrix-step').value);
    const validStep = Number.isInteger(step) && step >= 1 && step <= MATRIX_STEP_MAX;
    if (!validMin || !validMax || !validStep || min > max) {
      $('#matrix-min').value = state.matrixMin;
      $('#matrix-max').value = state.matrixMax;
      $('#matrix-step').value = state.matrixStep;
      return;
    }
    state.matrixMin = min;
    state.matrixMax = max;
    state.matrixStep = step;
    renderResults();
  }
  ['#matrix-min', '#matrix-max', '#matrix-step'].forEach(selector => $(selector).addEventListener('change', applyMatrixRange));
  function applyChartOptions() {
    const mode = $('#km-scale-mode').value;
    const step = Number($('#km-step').value);
    if (!['proportional', 'absolute'].includes(mode) || !Number.isFinite(step) || step < 1 || step > 500) {
      $('#km-scale-mode').value = state.kmScaleMode;
      $('#km-step').value = state.kmStep;
      return;
    }
    state.kmScaleMode = mode;
    state.kmStep = Math.round(step);
    $('#km-step').value = state.kmStep;
    state.dynamicColors = $('#dynamic-colors').checked;
    renderResults();
  }
  $('#km-scale-mode').addEventListener('change', applyChartOptions);
  $('#km-step').addEventListener('change', applyChartOptions);
  $('#dynamic-colors').addEventListener('change', applyChartOptions);
  function applyTheme(theme) {
    state.theme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = state.theme;
    document.documentElement.style.colorScheme = state.theme;
    $('meta[name="color-scheme"]').setAttribute('content', state.theme);
    document.querySelectorAll('[data-theme-option]').forEach(button => {
      const active = button.dataset.themeOption === state.theme;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    if (state.viewMode === 'chart') syncViewVisibility(state.distance.trim() === '');
  }
  document.querySelectorAll('[data-theme-option]').forEach(button => button.addEventListener('click', () => applyTheme(button.dataset.themeOption)));
  document.querySelectorAll('[data-view-mode]').forEach(button => button.addEventListener('click', () => {
    state.viewMode = button.dataset.viewMode;
    syncViewVisibility(state.distance.trim() === '');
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
    renderResults();
  });
  $('#clear-selection').addEventListener('click', () => {
    state.selected.clear();
    renderCities();
    renderResults();
  });
  $('#sort').addEventListener('change', event => {
    state.sort = event.target.value;
    renderResults();
  });
  document.addEventListener('click', event => {
    const detail = event.target.closest('[data-detail]');
    if (detail) {
      state.detail = detail.dataset.detail;
      renderDetail();
    }
    const source = event.target.closest('[data-source]');
    if (source) openSource(source.dataset.source);
  });
  document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => {
    const sources = button.dataset.view === 'sources';
    $('#query-view').hidden = sources;
    $('#sources-view').hidden = !sources;
    document.querySelectorAll('[data-view]').forEach(tab => {
      const active = tab === button;
      tab.classList.toggle('active', active);
      if (active) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
  }));
  $('#source-search').addEventListener('input', renderSources);
  $('#close-dialog').addEventListener('click', () => $('#source-dialog').close());
  $('#source-dialog').addEventListener('click', event => {
    if (event.target === $('#source-dialog')) $('#source-dialog').close();
  });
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
})();
