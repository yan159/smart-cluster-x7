'use strict';

const { limits } = require('./profile.js');
const symbols = { oil: 'OIL', coolant: 'H2O', atf: 'ATF' };

class Model {
    constructor() {
        this.warm = {};
        this.since = -1;
    }

    // Time above threshold advances only with new samples, never on a UI tick.
    update(data, p) {
        for (const key of Object.keys(limits)) {
            const t = data[key], at = data.time[key], limit = p[key+'Limit'];
            let w = this.warm[key];
            if (!Number.isFinite(t)) {
                if (w) w.start = null;
                continue;
            }
            if (!w || w.limit !== limit) {
                w = this.warm[key] = { limit, done: t > limit, start: null, last: at };
            }
            if (at - w.last >= 2500 || t <= limit) w.start = null;
            if (t > limit && w.start === null) w.start = at;
            if (w.start !== null && at - w.start >= 5000) w.done = true;
            w.last = at;
        }
    }

    temperatures(data, p, preview) {
        const items = [];
        for (const key of Object.keys(limits)) {
            const t = data[key], limit = p[key+'Limit'];
            if (!p[key] || !Number.isInteger(t) || data.time[key] < this.since) continue;
            if (!preview && (!p.warmup || this.warm[key].done)) continue;
            items.push([symbols[key], t+'°C', t / limit, t > limit ? 'done' : 'warm', false, p.layout]);
        }
        return items;
    }

    auto(data, p, drive) {
        if (!data.ready && !(drive && data.gear === 'D' && data.kmh !== null)) return [];
        return this.temperatures(data, p, false);
    }
}
module.exports = Model;
