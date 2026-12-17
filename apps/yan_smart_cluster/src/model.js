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
            items.push([symbols[key], t+'°C', t / limit, t > limit ? 'done' : 'warm', p.night && data.night, p.layout]);
        }
        return items;
    }

    sport(data, p) {
        const items = [];
        const metric = (name, value, unit, decimals, scale) => {
            if (p[name] && Number.isFinite(value) && data.time[name] >= this.since) {
                items.push([name.toUpperCase(), value.toFixed(decimals)+unit,
                    value/scale, 'sport', p.night && data.night, 'corners']);
            }
        };
        metric('boost', data.boost, 'bar', 2, 2.54);
        const ps = p.units === 'PS';
        metric('power', data.power === null ? null : data.power / (ps ? 0.73549875 : 1),
            p.units, 0, ps ? 400 : 294);
        metric('torque', data.torque, 'Nm', 0, 760);
        return items;
    }

    auto(data, p, drive) {
        if (!data.ready && !(drive && data.gear === 'D' && data.kmh !== null)) return [];
        const warm = this.temperatures(data, p, false);
        if (warm.length || data.ready) return warm;
        if (p.sport && data.sport && data.time.mode >= this.since) return this.sport(data,p);
        return [];
    }
}
module.exports = Model;
