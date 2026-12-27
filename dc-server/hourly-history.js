// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
// Site-local copy of hourly totals that an account explicitly chose to publish.
// It never contains device rows, access tokens, or the owner's private request.
const fs = require('fs'), path = require('path');
const VALID = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3])$/;
function createHourlyHistory(opts) {
    const file = opts.file, now = opts.now || Date.now;
    if (!file) throw new Error('hourly history needs a file path');
    let data = { v: 1, accounts: {} }, revision = 0;
    try { if (fs.existsSync(file)) { const raw = JSON.parse(fs.readFileSync(file, 'utf8')); if (raw && raw.v === 1 && raw.accounts && typeof raw.accounts === 'object') data = raw; } } catch (e) {}
    function write() { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(data), 'utf8'); fs.renameSync(tmp, file); }
    function valid(hours) {
        if (!Array.isArray(hours)) return []; const out = [], seen = new Set();
        for (const h of hours) { if (!h || !VALID.test(String(h.hour)) || Number.isNaN(Date.parse(h.hour + ':00:00Z')) || typeof h.points !== 'number' || !Number.isFinite(h.points) || h.points < 0) continue; if (seen.has(h.hour)) continue; seen.add(h.hour); out.push({ hour: h.hour, points: h.points }); }
        return out.sort((a, b) => a.hour < b.hour ? -1 : 1);
    }
    function listPublic() { return Object.values(data.accounts).filter(x => x && x.visible && x.pid && Array.isArray(x.hours) && x.hours.length); }
    return {
        replace(pid, hours, rec) {
            const prev = data.accounts[pid], r = rec || {}; data.accounts[pid] = { ...(prev || {}), pid, hours: valid(hours), visible: !!rec, key: r.publicId || pid, named: r.named === true, label: r.label || '', username: r.username || '', profile: r.profile || null, officialPoints: Number.isFinite(r.officialPoints) ? r.officialPoints : prev && prev.officialPoints != null ? prev.officialPoints : null, updatedAt: r.updatedAt || now(), expiresAt: r.expiresAt || now() + 30 * 86400e3 }; revision++; write(); return { floor: null };
        },
        apply(pid, hours, rec, tombstone) {
            const prev = data.accounts[pid]; if (!rec && !prev) return; const stamp = rec || tombstone || {};
            data.accounts[pid] = { ...(prev || {}), pid, key: stamp.key || (prev && prev.key) || pid, hours: valid(hours), visible: !!rec, named: !!(rec && rec.named === true), label: rec ? rec.label : '', username: rec ? rec.username || '' : '', profile: rec ? rec.profile || null : null, officialPoints: rec && Number.isFinite(rec.officialPoints) ? rec.officialPoints : prev && prev.officialPoints != null ? prev.officialPoints : null, updatedAt: stamp.updatedAt || now(), expiresAt: stamp.expiresAt || now() + 30 * 86400e3 };
            revision++; write();
        },
        get revision() { return revision; }, listPublic, _file: file, _accounts: () => data.accounts
    };
}
module.exports = { createHourlyHistory };
