'use strict';

// Integrate only consecutive, fresh D samples. Keep no history, coordinates or disk state.
class Trip {
    constructor() {
        this.reset();
    }

    reset() {
        this.elapsed = 0;
        this.km = 0;
        this.previous = null;
        this.parked = false;
        this.partial = false;
    }

    update(data) {
        const at = data.time.kmh, speed = data.kmh;
        if (data.ready) {
            this.parked = true;
            this.previous = null;
            return;
        }
        if (data.gear !== 'D' || !Number.isFinite(at) || at < 0 ||
            !Number.isFinite(speed) || speed < 0 || speed > 330) {
            if (this.previous && !['R','N'].includes(data.gear)) this.partial = true;
            this.previous = null;
            return;
        }
        if (!this.previous && at < data.time.gear) return;
        if (this.parked) this.reset();
        if (this.previous) {
            const dt = at - this.previous.at;
            if (dt === 0) {
                this.previous.speed = speed;
                return;
            }
            if (dt > 0 && dt < 2500) {
                this.elapsed += dt;
                this.km += (speed + this.previous.speed) * dt / 7200000;
            } else this.partial = true;
        }
        this.previous = { at, speed };
    }

    average() {
        return this.elapsed >= 10000 && this.km > 0 ? Math.round(this.km * 3600000 / this.elapsed) : null;
    }

    summary() {
        if (!this.parked || !this.km) return 'Нет поездки в D';
        const secs = Math.floor(this.elapsed / 1000);
        const clock = Math.floor(secs/60) + ':' + ('0'+secs%60).slice(-2);
        const speed = this.average();
        return (this.partial ? 'Часть D' : 'В D') + '    ' + this.km.toFixed(2) + ' км    ' + clock +
            (speed === null ? '' : '    ' + speed + ' км/ч');
    }
}
module.exports = Trip;
