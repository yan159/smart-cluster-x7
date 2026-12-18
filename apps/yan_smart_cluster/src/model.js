'use strict';

const Trip = require('./trip.js');
const { limits } = require('./profile.js');
const symbols = { oil: 'OIL', coolant: 'H2O', atf: 'ATF' };

class Model {
    constructor() {
        this.warm = {};
        this.started = null;
        this.finished = null;
        this.observed = new Set();
        this.trip = new Trip();
        this.engineTime = 0;
        this.standingTime = 0;
        this.motorSample = null;
        this.since = -1;
        this.road = false;
        this.speedSince = null;
        this.lastSpeed = null;
    }

    // Session counters use observed RPM intervals only, including a warm-up in P.
    updateMotor(data) {
        const at = data.time.rpm;
        if (!Number.isFinite(at) || !Number.isFinite(data.rpm) || data.rpm < 450) {
            this.motorSample = null;
            return;
        }
        const standing = data.kmh === 0 && Math.abs(data.time.kmh-at) <= 1000;
        const last = this.motorSample;
        if (last && at === last.at) {
            if (!standing) last.standing = false;
            return;
        }
        if (last && at > last.at && at-last.at < 2500) {
            this.engineTime += at-last.at;
            if (last.standing && standing) this.standingTime += at-last.at;
        }
        this.motorSample = {at,standing};
    }

    // Time above threshold advances only with new samples, never on a UI tick.
    update(data, p) {
        if (p.enabled) {
            this.trip.update(data,p.rest);
            this.updateMotor(data);
        }
        this.updateRoad(data,p);
        for (const key of this.observed) {
            if (!p[key] || p.temperatures === 'off' || this.warm[key].limit !== p[key+'Limit']) {
                this.observed.delete(key);
                this.finished = null;
                this.warm[key].history = [];
            }
        }
        if (!this.observed.size) this.started = null;
        for (const key of Object.keys(limits)) {
            const t = data[key], at = data.time[key], limit = p[key+'Limit'];
            let w = this.warm[key];
            if (!Number.isFinite(t)) {
                if (w) { w.valid = false; w.start = null; w.history = []; w.eta = null; }
                continue;
            }
            if (!w || w.limit !== limit) {
                w = this.warm[key] = { limit, done: t > limit, start: null, last: at, history:[], eta:null };
            }
            if (at - w.last >= 2500 || t <= limit) w.start = null;
            if (t > limit && w.start === null) w.start = at;
            if (w.start !== null && at - w.start >= 5000) w.done = true;
            if (t <= limit && !w.done && p[key] && p.temperatures !== 'off') {
                if (this.started === null) this.started = at;
                this.observed.add(key);
                this.finished = null;
                if (at-w.last >= 2500) w.history = [];
                const h = w.history;
                if (!h.length || at-h[h.length-1].at >= 1000) h.push({at,t});
                while (h.length && at-h[0].at > 90000) h.shift();
                const span = at-h[0].at, rise = t-h[0].t;
                const minutes = Math.ceil((limit+1-t)*span/(60000*rise));
                w.eta = span >= 30000 && rise >= 3 && t >= h[Math.max(0,h.length-2)].t &&
                    minutes > 0 && minutes <= 60 ? minutes : null;
            } else w.eta = null;
            w.valid = true;
            w.last = at;
        }
        if (this.finished === null && this.observed.size && p.temperatures !== 'off' &&
            Array.from(this.observed).every(k => p[k] && this.warm[k].done && Number.isFinite(data[k]))) {
            this.finished = Math.max(...Array.from(this.observed, k => this.warm[k].last));
        }
    }

    notice(now,p) {
        return p.temperatures !== 'off' && this.finished !== null &&
            Array.from(this.observed).every(k=>now-this.warm[k].last < 2500 && this.warm[k].valid) &&
            now >= this.finished && now-this.finished < 4500;
    }

    progress(now,p) {
        if (p.temperatures === 'off') return '';
        if (this.notice(now,p)) return 'Прогрев завершен';
        const pending = Array.from(this.observed).filter(k => p[k] && !this.warm[k].done);
        if (!pending.length) return '';
        if (pending.some(k => !this.warm[k].eta)) return 'Оценка прогрева    собираем данные';
        return 'До порогов примерно ' + Math.max(...pending.map(k=>this.warm[k].eta)) + ' мин';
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

    diesel(data,p) {
        const rows = [];
        const add = (key,text,level,time) => {
            if (time >= this.since) rows.push([key,text,level,'diesel',p.night && data.night,'corners']);
        };
        if (p.dieselView === 'fuel') {
            const fuel = this.counter(data,p.cityCounter).fuel;
            if (p.fuel && Number.isFinite(fuel)) add('FUEL',fuel.toFixed(1)+'L/100',null,data.time.trip);
            if (p.tank && Number.isFinite(data.tank)) add('TANK',data.tank+'L',null,data.time.range);
            if (p.range && Number.isFinite(data.range)) add('RANGE',data.range+'km',null,data.time.range);
        } else {
            if (p.dieselView === 'turbo' && p.boost && Number.isFinite(data.boost)) {
                add('BOOST',data.boost.toFixed(2)+'bar',data.boost/2.54,data.time.boost);
            }
            if (Number.isFinite(data.rpm)) add('RPM',data.rpm+'rpm',data.rpm/6000,data.time.rpm);
            if (p.temperatures !== 'off' && p.oil && Number.isFinite(data.oil)) {
                add('OIL',data.oil+'°C',data.oil/p.oilLimit,data.time.oil);
            }
            if (p.dieselView === 'engine' && p.temperatures !== 'off' && p.coolant && Number.isFinite(data.coolant)) {
                add('H2O',data.coolant+'°C',data.coolant/p.coolantLimit,data.time.coolant);
            }
        }
        return rows;
    }

    normal(data,p) {
        const mode = this.road ? 'highway' : p.base;
        if (mode === 'diesel') return this.diesel(data,p);
        const items = [];
        const push = (key, text) => items.push([key,text,1,mode,p.night && data.night,'top']);
        const fuel = source => {
            const value = this.counter(data,source).fuel;
            if (data.time.trip >= this.since && Number.isFinite(value)) push('FUEL', value.toFixed(1)+'L/100');
        };
        if (mode === 'travel' && data.gear === 'D' && this.trip.km > 0 && !this.trip.partial) {
            const trip = this.trip;
            if (trip.km < 9999) push('DIST',trip.km.toFixed(trip.km < 100 ? 1 : 0)+'km');
            if (trip.elapsed < 360000000) push('TIME',trip.duration(trip.elapsed));
            const remaining = trip.remaining(data.range);
            if (p.endurance && remaining && data.time.range >= this.since) push('ENDURANCE',trip.duration(remaining));
        }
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
        if (p.tank && ((mode === 'city' && p.city) || (mode === 'highway' && p.highway)) &&
            data.time.range >= this.since && Number.isFinite(data.tank)) push('TANK',data.tank+'L');
        return items;
    }

    temperatures(data, p, includeWarm) {
        const items = [];
        for (const key of Object.keys(limits)) {
            const t = data[key], limit = p[key+'Limit'];
            if (!p[key] || !Number.isInteger(t) || data.time[key] < this.since) continue;
            if (p.temperatures === 'off' || (!includeWarm && this.warm[key].done)) continue;
            items.push([symbols[key], t+'°C', t / limit, t > limit ? 'done' : 'warm', p.night && data.night, p.layout]);
            if (this.warm[key].eta) items[items.length-1][6] = { eta:this.warm[key].eta };
        }
        return items;
    }

    sport(data, p) {
        const items = [];
        const perf=p.sportLook.theme==='M Performance' && p.sportView!=='dynamics';
        const metric = (name, value, unit, decimals, scale) => {
            if (p[name] && Number.isFinite(value) && data.time[name] >= this.since) {
                items.push([name.toUpperCase(), value.toFixed(decimals)+unit,
                    value/scale, 'sport', p.night && data.night, 'corners']);
            } else if (perf && p[name]) {
                items.push([name.toUpperCase(), '-'+unit, null, 'sport', p.night && data.night, 'corners']);
            }
        };
        metric('boost', data.boost, 'bar', 2, 2.54);
        const ps = p.units === 'PS';
        const overrun=perf && data.overrun;
        const synced=Number.isFinite(data.rpm) && Math.abs(data.time.torque-data.time.rpm)<=800;
        const power=perf && synced && (overrun || (data.rpm===0 && data.torque===0)) ? 0 : data.power;
        metric('power', power === null ? null : power / (ps ? 0.73549875 : 1),
            p.units, 0, ps ? 400 : 294);
        if (!perf && p.graph && this.trip.curve.length) {
            const card = items.find(item => item[0] === 'POWER');
            if (card) card[6] = { graph:this.trip.graph(data.time.kmh) };
        }
        metric('torque', overrun ? 0 : data.torque, 'Nm', 0, 760);
        return items;
    }

    sportCards(data,p) {
        const standard = this.sport(data,p);
        const perf=p.sportLook.theme==='M Performance' && p.sportView!=='dynamics';
        if (!perf && (p.sportView === 'standard' || !p.sportView)) return standard;
        if (perf && !standard.length && p.sportView==='standard') return [];
        const rows = [];
        const add = (key,label,scale) => rows.push([key,label,scale,'sport',p.night && data.night,'corners']);
        if (p.sportView === 'dynamics') {
            if (Number.isFinite(data.rpm) && data.time.rpm >= this.since) add('RPM',data.rpm+'rpm',data.rpm/6000);
            if (data.gearNumber && data.time.gearNumber >= this.since) add('GEAR',String(data.gearNumber),null);
        } else {
            for (const item of standard) {
                if (p.sportView!=='pro') { rows.push(item); continue; }
                const key = item[0].toLowerCase();
                const peak = this.trip.peaks[key];
                item[6] = Object.assign({},item[6],{pro:true});
                if (Number.isFinite(peak)) item[6].peak = peak/({boost:2.54,power:294,torque:760})[key];
                rows.push(item);
            }
        }
        if (Number.isFinite(this.trip.acceleration) && data.time.kmh >= this.since &&
            (!Number.isFinite(data.now) || data.now-data.time.kmh <= 1200)) {
            const g = this.trip.acceleration;
            add('LONG',g.toFixed(2)+'g',g);
        } else if (perf) add('LONG','-g',null);
        return rows;
    }

    auto(data, p) {
        if (!p.enabled || (!data.ready && !(data.gear === 'D' && Number.isFinite(data.kmh)))) return [];
        if (p.rest && p.rest !== 'off' && data.gear === 'D' && data.kmh > 0 &&
            data.time.kmh < this.trip.reminderUntil) {
            return [['REST','',1,'travel',p.night && data.night,'top']];
        }
        const always = p.temperatures === 'always';
        const heating = this.temperatures(data,p,false);
        const temps = always ? this.temperatures(data,p,true) : heating;
        if (heating.length) return temps;
        if (!data.ready && p.sport && data.sport && data.time.mode >= this.since) {
            const sport = this.sportCards(data,p);
            if (sport.length) return sport;
        }
        const normal = this.normal(data,p);
        return normal.length ? normal : temps;
    }
}
module.exports = Model;
