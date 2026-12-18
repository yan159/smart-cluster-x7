'use strict';

// Integrate only consecutive, fresh D samples. The live buffer never goes to disk.
class Trip {
    constructor() {
        this.reset();
    }

    reset() {
        this.recorded = false;
        this.elapsed = 0;
        this.moving = 0;
        this.stopped = 0;
        this.reminderUntil = -1;
        this.km = 0;
        this.clearAcceleration();
        this.previous = null;
        this.parked = false;
        this.partial = false;
        this.peaks = {};
        this.departure = null;
        this.curve = [];
    }

    clearAcceleration() {
        this.acceleration = null;
        this.window = [];
    }

    // Signed longitudinal acceleration estimated from speed, no lateral sensor.
    sampleAcceleration(at,speed) {
        const last = this.window[this.window.length-1];
        if (last && last.at === at) {
            // Gear may update before speed in the same millisecond at departure.
            if (last.speed !== speed) {
                last.speed = speed;
                this.acceleration = null;
            }
            return;
        }
        if (last && (at < last.at || at-last.at > 1200)) this.clearAcceleration();
        while (this.window.length && at-this.window[0].at > 1200) this.window.shift();
        this.acceleration = null;
        const first = this.window[0];
        if (first && at-first.at >= 400) {
            const g = (speed-first.speed)*1000/((at-first.at)*3.6*9.80665);
            if (Math.abs(g) <= 1.5) {
                this.acceleration = Math.round(g*100)/100;
                this.peaks.accel = Math.max(this.peaks.accel || 0,this.acceleration);
                this.peaks.brake = Math.max(this.peaks.brake || 0,-this.acceleration);
            } else this.clearAcceleration();
        }
        if (!this.window.length || at-last.at >= 40) this.window.push({at,speed});
    }

    update(data, rest) {
        const at = data.time.kmh, speed = data.kmh;
        if (data.ready) {
            this.parked = true;
            this.previous = null;
            this.clearAcceleration();
            return;
        }
        // The two gear notifications can disagree briefly at a standstill.
        // Wait for them to settle without adding distance or granting P.
        if (data.gear==='?' && speed===0 && this.previous && this.previous.speed===0 &&
            data.now>=this.previous.at && data.now-this.previous.at<1000) {
            this.clearAcceleration();
            return;
        }
        if (data.gear !== 'D' || !Number.isFinite(at) || at < 0 ||
            !Number.isFinite(speed) || speed < 0 || speed > 330) {
            if (this.previous && !['R','N'].includes(data.gear)) this.partial = true;
            this.previous = null;
            this.clearAcceleration();
            return;
        }
        if (!this.previous && at < data.time.gear) return;
        if (this.parked) this.reset();
        if (this.departure === null) this.departure = at;
        this.sampleAcceleration(at,speed);
        for (const key of ['power','torque','boost','oil']) {
            const value = data[key], time = data.time[key];
            if (Number.isFinite(value) && Number.isFinite(time) && time >= this.departure &&
                (this.peaks[key] === undefined || value > this.peaks[key])) this.peaks[key] = value;
        }
        const sec = Math.floor(at/1000);
        while (this.curve.length && sec-this.curve[0].sec >= 30) this.curve.shift();
        if (Number.isFinite(data.power) && data.time.power >= this.departure) {
            const bin = Math.floor(data.time.power/1000);
            const last = this.curve[this.curve.length-1];
            if (!last || bin > last.sec) this.curve.push({sec:bin,kw:data.power});
            else if (bin === last.sec) last.kw = Math.max(last.kw,data.power);
        }
        if (this.previous) {
            const dt = at - this.previous.at;
            if (dt === 0) {
                this.previous.speed = speed;
                return;
            }
            if (dt > 0 && dt < 2500) {
                this.elapsed += dt;
                if (speed > 0 && this.previous.speed > 0) {
                    this.stopped = 0;
                    const period = Number(rest)*60000;
                    const before = this.moving;
                    this.moving += dt;
                    if (period > 0 && Math.floor(before/period) < Math.floor(this.moving/period)) {
                        this.reminderUntil = at+8000;
                    }
                } else {
                    this.stopped += dt;
                    if (this.stopped >= 900000) this.moving = 0;
                }
                this.km += (speed + this.previous.speed) * dt / 7200000;
            } else this.partial = true;
        }
        this.previous = { at, speed };
    }

    duration(ms) {
        const min = Math.floor(ms/60000);
        return Math.floor(min/60) + ':' + ('0'+min%60).slice(-2);
    }

    remaining(range) {
        if (this.partial || this.elapsed < 300000 || !Number.isFinite(range) || range <= 0) return null;
        const speed = this.km*3600000/this.elapsed;
        if (speed < 10 || speed > 330) return null;
        const ms = range*3600000/speed;
        return ms >= 60000 && ms < 360000000 ? ms : null;
    }

    graph(now) {
        const samples = Array(30).fill(null);
        for (const bin of this.curve) {
            const i = 29 + bin.sec - Math.floor(now/1000);
            if (i >= 0 && i < 30) samples[i] = Math.min(1,bin.kw/294);
        }
        return samples;
    }

    peakLabel(units) {
        const p = this.peaks, ps = units === 'PS';
        const values = [];
        if (Number.isFinite(p.power)) values.push(Math.round(p.power/(ps ? 0.73549875 : 1))+(ps ? ' л.с.' : ' кВт'));
        if (Number.isFinite(p.torque)) values.push(Math.round(p.torque)+' Нм');
        if (Number.isFinite(p.boost)) values.push(p.boost.toFixed(2)+' бар');
        return values.join('   ') || 'нет данных';
    }

    average() {
        return this.elapsed >= 10000 && this.km > 0 ? Math.round(this.km * 3600000 / this.elapsed) : null;
    }

    // Summarize only the observed D intervals. BC averages may span other drives.
    parkedCard(night,stops) {
        if (!this.parked || !this.recorded || !this.km || !this.elapsed) return null;
        const clock=ms=>{
            const seconds=Math.floor(ms/1000);
            const two=n=>('0'+n).slice(-2);
            const hours=Math.floor(seconds/3600);
            return hours>999 ? '--' : (hours ? hours+':' : '')+two(Math.floor(seconds/60)%60)+':'+two(seconds%60);
        };
        const speed=this.partial ? null : this.average();
        const distance=this.km<1 ? this.km.toFixed(2) : this.km.toFixed(this.km<1000 ? 1 : 0);
        const stats={distance, time:clock(this.elapsed), speed:speed===null ? '--' : String(speed),
            partial:this.partial, stops:stops && stops.count ? clock(stops.total) : null};
        if (stats.stops && Number.isFinite(stops.netMl)) stats.stopNetMl=stops.netMl;
        return ['TRIP','',null,'park',!!night,'top',stats];
    }

    summary() {
        if (!this.parked || !this.km) return 'Нет поездки в D';
        const secs = Math.floor(this.elapsed / 1000);
        const clock = Math.floor(secs/60) + ':' + ('0'+secs%60).slice(-2);
        const speed = this.partial ? null : this.average();
        return (this.partial ? 'Часть D' : 'В D') + '    ' + this.km.toFixed(2) + ' км    ' + clock +
            (speed === null ? '' : '    ' + speed + ' км/ч');
    }
}
module.exports = Trip;
