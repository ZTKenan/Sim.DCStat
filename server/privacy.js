// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// Proposed publication policy, independent of any leaderboard display limit.
const MIN_GROUP = 5;
const BOUNDS = Object.freeze([1e6, 1e7, 1e8]);
const integer = n => Number.isSafeInteger(n) && n >= 0;
const fields = (obj, allowed) => obj && typeof obj === 'object' && !Array.isArray(obj)
    && Object.keys(obj).every(key => allowed.includes(key));

// Accept only known edges in increasing order. A publisher can already have
// merged an interval. Never split it again or invent an absent distribution.
function distribution(row) {
    if (row.bins === undefined && row.bounds === undefined) return {};
    const { bins, bounds = BOUNDS } = row;
    if (!Array.isArray(bounds) || !bounds.length || bounds.length > BOUNDS.length ||
        !bounds.every((b, i) => BOUNDS.includes(b) && (!i || b > bounds[i - 1])) ||
        !Array.isArray(bins) || bins.length !== bounds.length + 1 ||
        !bins.every(integer) || bins.reduce((sum, n) => sum + n, 0) !== row.n) {
        throw new Error('invalid aggregate distribution');
    }

    const counts = bins.slice(), edges = bounds.slice();
    while (edges.length) {
        const i = counts.findIndex(n => n > 0 && n < MIN_GROUP);
        if (i === -1) return edges.length === BOUNDS.length
            ? { bins: counts } : { bins: counts, bounds: edges };

        // Merge upward, or downward at the top. Remove the shared edge and
        // recheck the result. Hiding just one count would allow subtraction.
        const j = Math.min(i, edges.length - 1);
        counts.splice(j, 2, counts[j] + counts[j + 1]);
        edges.splice(j, 1);
    }
    return {};
}

// Apply before publication and again at the reader. No named or ranked input.
function publicEntry(row) {
    if (!fields(row, ['t', 'n', 'g', 'bins', 'bounds']) || !fields(row.g, ['t']) ||
        !integer(row.t) || !row.t || row.t > 8640000000000000 ||
        !integer(row.n) || !integer(row.g.t) || !row.g.t) {
        throw new Error('invalid aggregate snapshot');
    }
    const groups = distribution(row);
    if (row.n < MIN_GROUP) return null;
    return { t: row.t, n: row.n, g: { t: row.g.t }, ...groups };
}

module.exports = { publicEntry, BOUNDS, MIN_GROUP };
