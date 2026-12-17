'use strict';

const subscriptions = [
    ['infrastructure.VehicleInformation', 'statusGearboxDrive', 'DataPowerTrain2'],
    ['infotainment.vehicle.Vehicle2', 'statusCarSpeed2'],
    ['infotainment.vehicle.CDS', 'statusEngineTemperature'],
    ['infrastructure.analytics.BasicDataSet', 'basicDataSet']
];

function clock() {
    const t = process.hrtime();
    return t[0] * 1000 + Math.floor(t[1] / 1000000);
}

function temperature(raw) {
    return Number.isInteger(raw) && raw >= 0 && raw < 255 ? raw - 48 : null;
}

class Readings {
    constructor() {
        this.samples = {};
        this.atfInitial = null;
        this.atfChanged = false;
    }

    receive(field, data, time) {
        const v = data || {};
        this.samples[field] = { v, time };
        if (field === 'basicDataSet') {
            const t = temperature(v.valueTemperatureTransmissionOil);
            if (t === null) return;
            if (this.atfInitial === null) this.atfInitial = t;
            if (t !== this.atfInitial) this.atfChanged = true;
        }
    }

    read(now) {
        const get = key => {
            const s = this.samples[key];
            return s && now >= s.time && now - s.time < 2500 ? s.v : null;
        };
        const stage = get('statusGearboxDrive');
        const selection = get('DataPowerTrain2');
        const car = get('statusCarSpeed2');
        const speed = car && car.speedVehicleCentreOfGravity;
        const values = [];
        if (stage) {
            const v = stage.statusActualStageDrive;
            values.push(Number.isInteger(v) ? ['?', 'P','R','N','D'][v] :
                ['P','R','N','D'].includes(v) ? v : '?');
        }
        if (selection) {
            const v = selection.statusGearSelectionDrive;
            const drive = Number.isInteger(v) && v >= 5 && v <= 13 ||
                typeof v === 'string' && /^_[1-9]$/.test(v);
            values.push(drive ? 'D' : [3,'P'].includes(v) ? 'P' :
                [1,'N'].includes(v) ? 'N' : [2,'R'].includes(v) ? 'R' : '?');
        }
        const gear = values[0] && values.every(v => v === values[0]) ? values[0] : '?';
        const park = gear === 'P';
        const temp = get('statusEngineTemperature') || {};
        const box = get('basicDataSet') || {};
        const kmh = Number.isInteger(speed) && speed >= 0 && speed < 65535 ? speed / 64 : null;
        const engineAt = this.samples.statusEngineTemperature;
        const boxAt = this.samples.basicDataSet;
        return {
            time: { oil: engineAt && engineAt.time, coolant: engineAt && engineAt.time, atf: boxAt && boxAt.time },
            ready: park && kmh === 0,
            gear,
            kmh,
            oil: temperature(temp.temperatureEngineOilDrive),
            coolant: temperature(temp.temperatureEngineDrive),
            atf: this.atfChanged ? temperature(box.valueTemperatureTransmissionOil) : null
        };
    }
}

function closeProxy(p) {
    Promise.resolve().then(() => p.shutdown()).catch(() => {});
}

function watch(builders, receive) {
    let closed = false;
    const proxies = [];
    const timers = [];
    const unsubscribe = [];
    function observe(field, name) {
        if (!field || closed) return;
        let serial = 0, pending = false;
        function update(data) {
            if (closed) return;
            serial++;
            receive(name, data, clock());
        }
        Promise.resolve().then(() => field.subscribe(update)).then(id => {
            if (typeof field.unsubscribe !== 'function') return;
            const remove = () => Promise.resolve().then(() => field.unsubscribe(id)).catch(() => {});
            if (closed) remove();
            else unsubscribe.push(remove);
        }).catch(() => {});
        // On ID7 the gearbox and BasicDataSet fields only send notifications.
        // Some SDK wrappers still expose a getter even if the unit has none.
        if (name !== 'statusCarSpeed2' && name !== 'statusEngineTemperature') return;
        if (typeof field.getValue !== 'function') return;
        // A delayed read must never override a newer notification or revive stale data.
        async function poll() {
            if (pending || closed) return;
            pending = true;
            const start = clock(), id = serial;
            try {
                const value = await field.getValue();
                if (!closed && serial === id && clock() - start < 1000) receive(name, value, start);
            } catch (_) {
                // Expiry is checked independently, including when a getter hangs.
            }
            pending = false;
        }
        timers.push(setInterval(poll, 750));
        poll();
    }
    async function connect(row) {
        const p = await builders.buildTypedProxy('de.bmw.' + row[0], '1');
        if (closed) return closeProxy(p);
        proxies.push(p);
        await p.init();
        if (closed) return;
        await p.waitUntilAvailable();
        if (!closed) row.slice(1).forEach(name => observe(p[name], name));
    }
    subscriptions.forEach(row => setImmediate(() => {
        if (!closed) connect(row).catch(() => {});
    }));
    return () => {
        if (closed) return;
        closed = true;
        timers.forEach(clearInterval);
        unsubscribe.forEach(remove => remove());
        proxies.forEach(closeProxy);
    };
}

module.exports = { Readings, watch, clock };
