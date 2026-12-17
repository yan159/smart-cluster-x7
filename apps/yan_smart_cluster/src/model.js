'use strict';

const Trip = require('./trip.js');
const { limits } = require('./profile.js');
const symbols = { oil: 'OIL', coolant: 'H2O', atf: 'ATF' };

class Model {
    constructor() {
        this.warm = {};
        this.trip = new Trip();
        this.since = -1;
        this.road = false;
        this.speedSince = null;
        this.lastSpeed = null;
    }

    // Time above threshold advances only with new samples, never on a UI tick.
    update(data, p) {
        if (p.enabled) this.trip.update(data);
        this.updateRoad(data,p);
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

    updateRoad(data,p) {
        const t = data.time.kmh;
        if (!p.enabled || !p.highway || !p.switching || data.gear !== 'D' || !Number.isFinite(data.kmh)) {
            this.road = false;
            this.speedSince = null;
            this.lastSpeed = null;
            return;
        }
        if (this.lastSpeed !== null && (t < this.lastSpeed || t - this.lastSpeed >= 2500)) {
            this.speedSince = null;
            this.road = false;
        }
        this.lastSpeed = t;
        if (this.road ? data.kmh < 70 : data.kmh > 90) {
            if (this.speedSince === null) this.speedSince = t;
            if (t-this.speedSince >= (this.road ? 180000 : 120000)) {
                this.road = !this.road;
                this.speedSince = null;
            }
        } else this.speedSince = null;
    }

    counter(data,source) {
        if (source === 'bc1') return { avg:data.avg, fuel:data.fuel, name:'БК 1' };
        if (source === 'bc2') return { avg:data.avg2, fuel:data.fuel2, name:'БК 2' };
        return { avg:null, fuel:null, name:'Выкл' };
    }

    normal(data,p) {
        const mode = this.road ? 'highway' : p.base;
        const items = [];
        const push = (key, text) => items.push([key,text,1,mode,p.night && data.night,'top']);
        const fuel = source => {
            const value = this.counter(data,source).fuel;
            if (data.time.trip >= this.since && Number.isFinite(value)) push('FUEL', value.toFixed(1)+'L/100');
        };
        if (mode === 'city' && p.city) {
            const local = p.speedSource === 'drive';
            const speed = local ? this.trip.average() : this.counter(data,p.cityCounter).avg;
            const fresh = (local ? data.time.kmh : data.time.trip) >= this.since;
            if (p.avg && fresh && Number.isFinite(speed) && (!local || (data.gear === 'D' && !this.trip.partial))) {
                push('SPEED', Math.round(speed)+'km/h');
            }
            if (p.fuel) fuel(p.cityCounter);
        }
        if (mode === 'highway' && p.highway) {
            fuel(p.highwayFuel);
            if (data.time.range >= this.since && p.range && Number.isFinite(data.range)) push('RANGE', data.range+'km');
        }
        return items;
    }

    temperatures(data, p, includeWarm) {
        const items = [];
        for (const key of Object.keys(limits)) {
            const t = data[key], limit = p[key+'Limit'];
            if (!p[key] || !Number.isInteger(t) || data.time[key] < this.since) continue;
            if (p.temperatures === 'off' || (!includeWarm && this.warm[key].done)) continue;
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

    auto(data, p) {
        if (!p.enabled || (!data.ready && !(data.gear === 'D' && Number.isFinite(data.kmh)))) return [];
        const always = p.temperatures === 'always';
        const heating = this.temperatures(data,p,false);
        const temps = always ? this.temperatures(data,p,true) : heating;
        if (heating.length) return temps;
        if (!data.ready && p.sport && data.sport && data.time.mode >= this.since) {
            const sport = this.sport(data,p);
            if (sport.length) return sport;
        }
        const normal = this.normal(data,p);
        return normal.length ? normal : temps;
    }
}
module.exports = Model;
