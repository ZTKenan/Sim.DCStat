// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// Only aggregate snapshots enter this view. Keep them in memory for the tab.
const el = id => document.getElementById(id);
const chart = el('chart');
const fmt = new Intl.NumberFormat('zh-CN');
const small = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 3 });
const stamp = t => new Date(t).toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
let data, days = 7, mode = 'gain';

function svg(tag, attrs, label) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (label) node.textContent = label;
    chart.append(node);
    return node;
}

function distribution(entry, meta) {
    el('bins').replaceChildren();
    const edges = entry.bounds ?? meta.bounds;
    const merged = edges.length < meta.bounds.length;
    el('suppression').textContent = !entry.bins ? '本次快照仅提供全站总数。' :
        (merged ? '部分区间已合并。' : '') + '区间含下限、不含上限。横条表示人数占比。';
    if (!entry.bins) return;
    const bounds = edges.map(v => small.format(v));
    const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
    entry.bins.forEach((n, i) => {
        const bin = document.createElement('div');
        const label = document.createElement('span');
        label.textContent = i === 0 ? '不足' + bounds[i] : i === bounds.length
            ? bounds[i - 1] + '及以上' : bounds[i - 1] + ' – ' + bounds[i];
        const count = document.createElement('strong');
        count.textContent = fmt.format(n) + ' 人';
        const share = document.createElement('span');
        share.className = 'share';
        share.textContent = n > 0 && n / entry.n < 0.001 ? '<0.1%' : percent.format(n / entry.n);
        const bar = document.createElement('progress');
        bar.max = entry.n;
        bar.value = n;
        bar.setAttribute('aria-label', label.textContent);
        bar.setAttribute('aria-valuetext', count.textContent + '，占 ' + share.textContent);
        bin.append(label, bar, count, share);
        el('bins').append(bin);
    });
}

function draw() {
    if (!data?.entries.length || el('report').hidden) return;
    const { entries, meta } = data;
    const last = entries.at(-1);
    const rows = entries.filter(e => e.t > last.t - days * 86400e3);
    const first = rows[0];
    const delta = last.g.t - first.g.t;
    el('total').textContent = fmt.format(last.g.t);
    el('delta').textContent = rows.length === 1 ? '—' : (delta > 0 ? '+' : '') + fmt.format(delta);
    el('delta').classList.toggle('negative', delta < 0);
    el('count').textContent = fmt.format(last.n);
    document.querySelectorAll('button[data-days],button[data-mode]').forEach(button => {
        const d = button.dataset;
        button.setAttribute('aria-pressed', d.days ? Number(d.days) === days : d.mode === mode);
    });

    chart.replaceChildren();
    const points = [];
    let gaps = 0, broken = true;
    rows.forEach((row, i) => {
        const prev = rows[i - 1];
        const dt = prev && row.t - prev.t;
        if (prev && dt > 1.5 * meta.sampleMs) { broken = true; gaps++; }
        if (mode === 'gain' && (!prev || dt <= 0 || dt > 1.5 * meta.sampleMs)) return;
        const value = mode === 'gain' ? Math.round((row.g.t - prev.g.t) * 3600e3 / dt) : row.g.t;
        points.push({ t: row.t, value, broken });
        broken = false;
    });
    el('detail').textContent = rows.length + ' 个快照 · 每 ' + fmt.format(meta.sampleMs / 60000) +
        ' 分钟采样 · ' + (gaps ? gaps + ' 处缺失，图中已断开' : '无采样断档') + ' · 本地时间';
    el('point').textContent = '';
    chart.onpointermove = chart.onkeydown = null;
    chart.setAttribute('aria-valuemax', Math.max(1, points.length));
    if (!points.length) {
        chart.setAttribute('aria-valuenow', 1);
        chart.setAttribute('aria-valuetext', '暂无连续采样点');
        svg('text', { x: '50%', y: '50%', 'text-anchor': 'middle' }, '暂无连续采样点');
        return;
    }

    const width = chart.clientWidth, height = chart.clientHeight;
    const values = points.map(p => p.value);
    const top = Math.max(...values), bottom = Math.min(...values);
    const pad = (top - bottom) * 0.08 || 1;
    const left = width < 500 ? 73 : 92, right = width - 10, floor = height - 30;
    const x = t => left + (right - left) * (t - first.t) / (last.t - first.t || 1);
    const y = n => floor - (n - bottom + pad) * (floor - 8) / (top - bottom + 2 * pad);
    const axis = top - bottom < 1e-4 * Math.max(Math.abs(top), 1) ? fmt : small;
    for (let i = 0; i <= 4; i++) {
        const value = bottom - pad + (top - bottom + 2 * pad) * i / 4;
        svg('line', { x1: left, x2: right, y1: y(value), y2: y(value) });
        svg('text', { x: left - 9, y: y(value) + 4, 'text-anchor': 'end' }, axis.format(Math.round(value)));
    }
    const ticks = Math.min(rows.length, width < 480 ? 2 : width < 760 ? 3 : 5);
    for (let i = 0; i < ticks; i++) {
        const t = rows[Math.round((rows.length - 1) * i / (ticks - 1 || 1))].t;
        const align = i === 0 ? 'start' : i === ticks - 1 ? 'end' : 'middle';
        svg('text', { x: x(t), y: height - 6, 'text-anchor': align }, stamp(t));
    }
    svg('path', { d: points.map(p => (p.broken ? 'M' : 'L') + x(p.t) + ' ' + y(p.value)).join(' ') });
    const cursor = svg('line', { class: 'cursor', y1: 6, y2: floor });
    const dot = svg('circle', { r: 5 });
    let index;
    function select(i) {
        index = Math.min(points.length - 1, Math.max(0, i));
        const p = points[index];
        cursor.setAttribute('x1', x(p.t));
        cursor.setAttribute('x2', x(p.t));
        dot.setAttribute('cx', x(p.t));
        dot.setAttribute('cy', y(p.value));
        el('point').textContent = stamp(p.t) + ' · ' + fmt.format(p.value);
        chart.setAttribute('aria-valuenow', index + 1);
        chart.setAttribute('aria-valuetext', el('point').textContent);
    }
    chart.onpointermove = e => {
        const px = e.clientX - chart.getBoundingClientRect().left;
        select(points.reduce((best, p, i) =>
            Math.abs(x(p.t) - px) < Math.abs(x(points[best].t) - px) ? i : best, 0));
    };
    chart.onkeydown = e => {
        const keys = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: points.length - 1 };
        if (!Object.hasOwn(keys, e.key)) return;
        e.preventDefault();
        select(keys[e.key]);
    };
    select(points.length - 1);
}

async function refresh() {
    el('refresh').disabled = true;
    try {
        const res = await fetch('api/bootstrap', { cache: 'no-store', credentials: 'omit',
            signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error();
        data = await res.json();
        const { entries, meta } = data;
        el('source').textContent = meta.demo ? '离线演示 · 合成数据' : 'WFSim 社区项目';
        el('report').hidden = !entries.length;
        if (!entries.length) {
            el('status').textContent = meta.configured
                ? '暂无可公开的汇总，等待下一次有效采样。' : '尚未配置公开汇总数据源。';
            return;
        }
        const warning = !meta.configured ? '尚未配置数据源 · ' : meta.stale ? '数据源暂时不可用 · ' : '';
        el('status').textContent = warning +
            '最近快照 ' + stamp(entries.at(-1).t) + ' · 保留 ' + meta.retentionDays + ' 天';
        distribution(entries.at(-1), meta);
        draw();
    } catch {
        el('status').textContent = '暂时无法获取统计数据，请稍后刷新。';
        el('report').hidden = true;
    } finally {
        el('refresh').disabled = false;
    }
}

document.querySelectorAll('button[data-days],button[data-mode]').forEach(button => {
    button.onclick = () => {
        if (button.dataset.days) days = Number(button.dataset.days);
        if (button.dataset.mode) mode = button.dataset.mode;
        draw();
    };
});
new ResizeObserver(draw).observe(chart);
el('refresh').onclick = refresh;
refresh();
