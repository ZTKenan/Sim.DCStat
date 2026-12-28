// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
// Public chart projection of explicitly published hourly totals. The upstream
// snapshots stay untouched; this projection never stores any device details.
const crypto = require('crypto');
const anonymousLabel = '未具名';
function createPublicHistory(state, store) {
    function numeric(key) {
        const k = 'hourly-history:' + key; if (state.idMap[k] != null) return Number(state.idMap[k]);
        const id = Math.max(1000000000, Number(state.nextId) || 0) + 1; state.nextId = id; state.idMap[k] = id; return id;
    }
    function selected(records) {
        const list = [], profiles = new Set(), namesSeen = new Set();
        for (const r of records) {
            if (!r || !r.visible) continue;
            let id;
            if (r.named) {
                const key = 'hourly-history:named:' + (r.profile || r.username || r.pid);
                if (r.profile && state.profiles['p:' + r.profile] != null) { id = Number(state.profiles['p:' + r.profile]); state.idMap[key] = id; }
                else if (state.idMap[key] != null) id = Number(state.idMap[key]);
                else id = numeric('named:' + (r.profile || r.username || r.pid));
                if (profiles.has(String(id))) continue; profiles.add(String(id)); state.names[id] = String(r.label || r.username || state.names[id] || '已授权的贡献者');
            } else id = numeric('anonymous:' + r.pid);
            list.push({ r, id, name: r.named ? String(r.label || r.username || '已授权的贡献者') : anonymousLabel, named: r.named === true });
        }
        return list;
    }
    function shape(item) {
        const rows = (item.r.hours || []).slice().sort((a, b) => a.hour < b.hour ? -1 : 1);
        if (!rows.length) return null;
        let sum = 0; for (const h of rows) sum += h.points;
        let anchor = Number(item.r.officialPoints); if (!Number.isFinite(anchor) || anchor < 0) anchor = 0;
        // officialPoints is the visible official total at the last complete hour.
        // Subtracting all observed hours gives the opening balance. The remainder
        // is never distributed over individual hours.
        const base = anchor >= sum ? anchor - sum : 0;
        let running = base; const byHour = [];
        for (const h of rows) { const t = Date.parse(h.hour + ':00:00Z'); byHour.push({ t, before: running, after: running + h.points }); running += h.points; }
        const byT = new Map(), first = byHour[0].t, last = byHour[byHour.length - 1].t;
        for (const h of byHour) { for (const t of [h.t, h.t + 3600e3]) { if (!byT.has(t)) byT.set(t, { t, value: valueAt(t) }); } }
        function valueAt(t) {
            if (t <= first) return byHour[0].before; const end = last + 3600e3; if (t >= end) return byHour[byHour.length - 1].after;
            const h = byHour[Math.floor((t - first) / 3600e3)]; return h.before + (h.after - h.before) * ((t - h.t) / 3600e3);
        }
        return { id: item.id, name: item.name, named: item.named, byT, valueAt, first, end: last + 3600e3, latest: byHour[byHour.length - 1].after, profile: item.r.profile || null };
    }
    function project(entries, days) {
        const out = entries.map(e => { const o = { t:e.t, i:Array.isArray(e.i)?e.i.slice():e.i, p:Array.isArray(e.p)?e.p.slice():e.p }; for (const k of ['w','r','ra','rw','rm']) if (Array.isArray(e[k])) o[k] = e[k].slice(); for (const k of ['x','xw','xr','nf','g','h','hr','ha','hd']) if (e[k] !== undefined) o[k] = e[k]; return o; });
        const viewItems = selected(store.listPublic()).map(shape).filter(Boolean);
        if (!viewItems.length) return out;
        const cutoff = days > 0 ? Date.now() - days * 86400e3 : 0;
        const byT = new Map(out.map(e => [e.t, e]));
        function ensure(t) { let e = byT.get(t); if (!e) { e = { t, i: [], p: [] }; byT.set(t, e); out.push(e); } return e; }
        function put(e, id, p) { const k = e.i.indexOf(id); if (k >= 0) e.p[k] = p; else { e.i.push(id); e.p.push(p); } }
        for (const v of viewItems) {
            // Incremental merge: keep the auto-recorded snapshot values and only fill
            // the hours/slots that the snapshot did not have for this contributor.
            for (const e of out) {
                if (e.t < v.first || e.t > v.end) continue;
                if (Array.isArray(e.i) && e.i.indexOf(v.id) >= 0) continue;
                put(e, v.id, v.valueAt(e.t));
            }
            for (const [t, o] of v.byT) { if (t < cutoff) continue; const e = ensure(t); if (Array.isArray(e.i) && e.i.indexOf(v.id) >= 0) continue; put(e, v.id, o.value); }
        }
        for (const e of out) { if (e.i.includes(undefined) || e.i.length !== e.p.length) throw new Error('invalid snapshot projection'); }
        out.sort((a, b) => a.t - b.t);
        return out;
    }
    function members(entries) {
        const view = project(entries, 0), last = view.length ? view[view.length - 1] : null; if (!last) return [];
        const list = []; for (let k = 0; k < last.i.length; k++) { const id = last.i[k], name = state.names[id]; if (name == null) continue; list.push({ id, key: 'hourly:' + id, name, profile: null, pts: last.p[k], week: last.w ? last.w[k] : 0, recent: last.r ? last.r[k] : 0, rankAll: null, rankWeek: null, rankRecent: null, contributorRank: null }); }
        return list.sort((a, b) => (Number(b.pts) || 0) - (Number(a.pts) || 0));
    }
    return { project, members, _shape: shape };
}
module.exports = {createPublicHistory, anonymousLabel};
