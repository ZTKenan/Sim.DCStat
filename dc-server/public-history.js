// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
// Public chart projection of explicitly published hourly totals. The upstream
// snapshots stay untouched; this projection never stores any device details.
const crypto = require('crypto');
const anonymousLabel = '匿名';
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
            // A named account may choose to publish as anonymous. That choice hides the
            // name on every public projection and keeps the uploaded curve out of the
            // public ranking; official snapshots remain a separate public source.
            const shownNamed = r.named === true && r.anonymousDisplay !== true;
            if (shownNamed) {
                const key = 'hourly-history:named:' + (r.profile || r.username || r.pid);
                if (r.profile && state.profiles['p:' + r.profile] != null) { id = Number(state.profiles['p:' + r.profile]); state.idMap[key] = id; }
                else if (state.idMap[key] != null) id = Number(state.idMap[key]);
                else id = numeric('named:' + (r.profile || r.username || r.pid));
                if (profiles.has(String(id))) continue; profiles.add(String(id)); state.names[id] = String(r.label || r.username || state.names[id] || '已授权的贡献者');
            } else id = numeric('anonymous:' + r.pid);
            list.push({ r, id, name: shownNamed ? String(r.label || r.username || '已授权的贡献者') : anonymousLabel, named: shownNamed });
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
        const byT = new Map(), first = byHour[0].t, last = byHour[byHour.length - 1].t, end = last + 3600e3;
        // The ledger is sparse: a gap is not an extra hour. Find the recorded hour by
        // time instead of indexing it as if every hour existed; a gap holds the last
        // recorded cumulative value until the next observed hour starts.
        function valueAt(t) {
            if (!(t > first)) return byHour[0].before;
            if (t >= end) return byHour[byHour.length - 1].after;
            let lo = 0, hi = byHour.length - 1, at = 0;
            while (lo <= hi) { const mid = (lo + hi) >> 1; if (byHour[mid].t <= t) { at = mid; lo = mid + 1; } else hi = mid - 1; }
            const h = byHour[at];
            if (t >= h.t + 3600e3) return h.after;
            return h.before + (h.after - h.before) * ((t - h.t) / 3600e3);
        }
        for (const h of byHour) {
            for (const [t, value] of [[h.t, h.before], [h.t + 3600e3, h.after]]) {
                const at = byT.get(t);
                if (!at) byT.set(t, { t, value });
                else if (at.value !== value) at.value = value;
            }
        }
        return { id: item.id, name: item.name, named: item.named, byT, valueAt, first, end, latest: byHour[byHour.length - 1].after, profile: item.r.profile || null };
    }
    function project(entries, days) {
        const out = entries.map(e => { const o = { t:e.t, i:Array.isArray(e.i)?e.i.slice():e.i, p:Array.isArray(e.p)?e.p.slice():e.p }; for (const k of ['w','r','ra','rw','rm']) if (Array.isArray(e[k])) o[k] = e[k].slice(); for (const k of ['x','xw','xr','nf','c','g','h','hr','ha','hd']) if (e[k] !== undefined) o[k] = e[k]; return o; });
        const viewItems = selected(store.listPublic()).map(shape).filter(Boolean);
        if (!viewItems.length) return out;
        const cutoff = days > 0 ? Date.now() - days * 86400e3 : 0;
        const byT = new Map(out.map(e => [e.t, e]));
        const baseFirst = out.length ? out[0].t : Infinity, baseLast = out.length ? out[out.length - 1].t : -Infinity;
        const firstSnap = out.length ? out[0] : null, lastSnap = out.length ? out[out.length - 1] : null;
        function cloneSnapshot(e, t) {
            const o = { t, i: e.i.slice(), p: e.p.slice() };
            for (const k of ['w','r','ra','rw','rm','x','xw','xr','nf','g','h','hr','ha','hd']) if (Array.isArray(e[k])) o[k] = e[k].slice();
            return o;
        }
        // A synthetic hourly point outside the snapshot range must keep the full public
        // membership of the nearest real snapshot, otherwise the newest entry would
        // list only the published owner and hide every other username from clients.
        function ensure(t) { let e = byT.get(t); if (!e) { const src = t < baseFirst ? firstSnap : lastSnap; e = src ? cloneSnapshot(src, t) : { t, i: [], p: [] }; byT.set(t, e); out.push(e); } return e; }
        function put(e, id, p) { const k = e.i.indexOf(id); if (k >= 0) e.p[k] = p; else { e.i.push(id); e.p.push(p); } }
        for (const v of viewItems) {
            // Incremental merge: keep the auto-recorded snapshot values and only fill
            // the hours/slots that the snapshot did not have for this contributor.
            for (const e of out) {
                if (e.t < v.first || e.t > v.end) continue;
                if (Array.isArray(e.i) && e.i.indexOf(v.id) >= 0) continue;
                put(e, v.id, v.valueAt(e.t));
            }
            for (const [t, o] of v.byT) {
                if (t < cutoff) continue;
                // Existing snapshots already receive the interpolated hourly value above;
                // only synthesize hourly points before the first or after the last snapshot.
                if (t >= baseFirst && t <= baseLast) continue;
                const fresh = !byT.has(t), e = ensure(t), at = e.i.indexOf(v.id);
                if (at >= 0) { if (fresh) e.p[at] = o.value; continue; }
                put(e, v.id, o.value);
            }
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
