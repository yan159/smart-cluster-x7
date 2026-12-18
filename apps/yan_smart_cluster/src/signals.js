'use strict';

const subscriptions = [
    ['infrastructure.VehicleInformation', 'statusGearboxDrive', 'DataPowerTrain2'],
    ['infotainment.vehicle.Vehicle2', 'statusCarSpeed2'],
    ['infotainment.vehicle.CDS', 'statusEngineTemperature', 'statusEngineSpeed2'],
    ['infotainment.drivingexcitement.FES', 'statusActualValueTorque2', 'statusSwitchDriveDynamicSport2',
        'statusFESVehicleDynamicSwitchHMI'],
    ['infotainment.vehicle.Vehicle', 'statusNewCurrentUnitsStatusExt', 'statusDayNightChangeOver'],
    ['infotainment.KombiIF', 'statusRangeTankStatus', 'statusBordcomputerAverage'],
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
        const old = this.samples[field];
        if (!Number.isFinite(time) || (old && time < old.time)) return;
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
        const actual = stage && stage.statusActualGearDrive;
        const selected = selection && selection.statusGearSelectionDrive;
        const current = Number.isInteger(actual) ? actual-2 :
            typeof actual === 'string' && /^G[1-8]$/.test(actual) ? Number(actual[1]) : null;
        const fallback = Number.isInteger(selected) ? selected-4 :
            typeof selected === 'string' && /^_[1-8]$/.test(selected) ? Number(selected[1]) : null;
        const number = current >= 1 && current <= 8 ? current : fallback;
        const gearNumber = gear === 'D' && number >= 1 && number <= 8 ? number : null;
        const temp = get('statusEngineTemperature') || {};
        const box = get('basicDataSet') || {};
        const kmh = Number.isInteger(speed) && speed >= 0 && speed < 65535 ? speed / 64 : null;
        const at = k => this.samples[k] ? this.samples[k].time : -1;
        const raw = (key, member, max) => {
            const n = (get(key) || {})[member];
            return Number.isInteger(n) && n >= 0 && n < max ? n : null;
        };
        const mode = (get('statusFESVehicleDynamicSwitchHMI') || {}).actualValueModeDrivingExperience;
        const sport = [1,2,3,'SPORT_DYNAMIC','SPORT_EXPERT','SPORT_INDIVIDUAL','SPORT','SPORT_PLUS'].includes(mode);
        const ambient = get('statusDayNightChangeOver');
        const light = ambient && (ambient.dayNightChangeOver || ambient);
        const night = [2,'NACHT'].includes(light);
        const hasLight = night || [1,'TAG'].includes(light);
        const hasMode = sport || [4,5,6,7,8,9,10,'COMFORT','COMFORT_PLUS','COMFORT_INDIVIDUAL',
            'ECO_PRO_EFFICIENT','ECO_PRO','ECO_PRO_PLUS','ECO_PRO_INDIVIDUAL','ADAPTIVE'].includes(mode);
        const unit = (get('statusNewCurrentUnitsStatusExt') || {}).unitOfMeasurementAirPressure;
        const pressure = raw('statusSwitchDriveDynamicSport2','displayBoostPressure',255);
        const factor = [1,2,'KPA','BAR'].includes(unit) ? 0.01 : [3,'PSI'].includes(unit) ? 0.006894757 : null;
        const boost = pressure === null || !factor ? null : pressure*factor;
        const tr = raw('statusActualValueTorque2','actualValueTorqueCrankshaft',4095);
        const torque = tr === null || tr < 2047 ? null : (tr - 2047) / 2;
        const rpm = raw('statusEngineSpeed2','actualValueRPMEngineCrankshaft',65535);
        const engineRpm = rpm !== null && rpm <= 32000 ? (rpm===0 ? 0 : Math.max(1,Math.round(rpm/4))) : null;
        const msaValue=(get('statusPushButtonMSA2') || {}).statusFunctionMSA;
        const msa=[1,'MSA_AKTIVIERT'].includes(msaValue) ? true :
            [0,'MSA_DEAKTIVIERT'].includes(msaValue) ? false : null;
        const skew = Math.abs(at('statusEngineSpeed2')-at('statusActualValueTorque2'));
        const power = torque === null || !rpm || rpm > 32000 || skew > 800 ? null : torque * rpm / 4 / 9549.297;
        const trip = get('statusBordcomputerAverage') || {};
        const tripSpeed = raw('statusBordcomputerAverage','speedAverage1BC1',3301);
        const tripFuel = raw('statusBordcomputerAverage','consumptionAverage1BC1',1000);
        const speed2 = raw('statusBordcomputerAverage','speedAverage2BC2',3301);
        const fuelRaw2 = raw('statusBordcomputerAverage','consumptionAverage2BC2',1000);
        const speedUnit = trip.statusUnitOfMeasurementSpeedBC;
        const fuelUnit = trip.statusUnitOfMeasurementConsumptionBC;
        const kmhAverage = n => n !== null && [1,'KM_S_H__KM'].includes(speedUnit) ? n/10 : null;
        const litresPer100 = n => n !== null && [1,'VERBRAUCH_IN_L_S_100KM'].includes(fuelUnit) ? n/10 : null;
        const avg = kmhAverage(tripSpeed), avg2 = kmhAverage(speed2);
        const fuel = litresPer100(tripFuel), fuel2 = litresPer100(fuelRaw2);
        const odometer = raw('statusRangeTankStatus','mileageKilometre',16777215);
        const range = raw('statusRangeTankStatus','range',4095);
        // Same KombiIF notification as range. Do not infer litres from the range estimate.
        // The M50d has a nominal 80 L tank. Allow headroom but reject impossible values.
        const tank = raw('statusRangeTankStatus','fluidLevelFuelTank',101);
        const engineAt = this.samples.statusEngineTemperature;
        const boxAt = this.samples.basicDataSet;
        return {
            time: { oil: engineAt && engineAt.time, coolant: engineAt && engineAt.time, atf: boxAt && boxAt.time,
                night: at('statusDayNightChangeOver'), gear: Math.max(at('DataPowerTrain2'),at('statusGearboxDrive')),
                kmh: at('statusCarSpeed2'), range: at('statusRangeTankStatus'),
                trip: at('statusBordcomputerAverage'), mode: at('statusFESVehicleDynamicSwitchHMI'),
                rpm:at('statusEngineSpeed2'), msa:at('statusPushButtonMSA2'),
                gearNumber:at(current >= 1 && current <= 8 ? 'statusGearboxDrive' : 'DataPowerTrain2'),
                torque: at('statusActualValueTorque2'),
                power: Math.min(at('statusActualValueTorque2'),at('statusEngineSpeed2')),
                boost: Math.min(at('statusSwitchDriveDynamicSport2'),at('statusNewCurrentUnitsStatusExt')) },
            // A negative crankshaft torque represents no positive drive torque.
            overrun:tr!==null && tr<2047,
            sport, hasMode, hasLight, power, torque, boost, night, avg, avg2, fuel, fuel2, range, tank,
            ready: park && kmh === 0,
            gear, gearNumber, msa, rpm:engineRpm, odometer, now,
            kmh,
            oil: temperature(temp.temperatureEngineOilDrive),
            coolant: temperature(temp.temperatureEngineDrive),
            atfPending: !this.atfChanged && temperature(box.valueTemperatureTransmissionOil) !== null,
            atf: this.atfChanged ? temperature(box.valueTemperatureTransmissionOil) : null
        };
    }
}

function closeProxy(p) {
    Promise.resolve().then(() => p.shutdown()).catch(() => {});
}

function watch(builders, receive, initialDelay, rows) {
    let closed = false;
    const proxies = new Set();
    const retries = new Set();
    // Autostart can precede the providers. Retry only the failed operation.
    function retry(task, attempt) {
        if (closed) return;
        const delay = Math.min(60000, (initialDelay || 2000) * Math.pow(2,Math.min(5,attempt)));
        const handle = setTimeout(() => {
            retries.delete(handle);
            if (!closed) task(attempt+1);
        },delay);
        retries.add(handle);
    }
    const timers = [];
    const unsubscribe = [];
    function observe(field, name) {
        if (!field || closed) return;
        let serial = 0, pending = false, lastEvent = -Infinity;
        function update(data) {
            if (closed) return;
            serial++;
            lastEvent = clock();
            receive(name, data, lastEvent);
        }
        async function subscribe(attempt) {
            try {
                const id = await field.subscribe(update);
                if (typeof field.unsubscribe !== 'function') return;
                const remove = () => Promise.resolve().then(() => field.unsubscribe(id)).catch(() => {});
                if (closed) remove();
                else unsubscribe.push(remove);
            } catch (_) { retry(subscribe,attempt); }
        }
        if (typeof field.subscribe === 'function') subscribe(0);
        // On ID7 the gearbox and BasicDataSet fields only send notifications.
        // Some SDK wrappers still expose a getter even if the unit has none.
        if (['DataPowerTrain2','basicDataSet','statusGearboxDrive'].includes(name)) return;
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
        // Notifications normally supply fast-changing inputs. Read only quiet fields.
        const every = ['statusCarSpeed2','statusEngineTemperature'].includes(name) ? 750 : 1200;
        timers.push(setInterval(() => {
            if (clock() - lastEvent >= every) poll();
        }, every));
        poll();
    }
    async function connect(row, attempt) {
        if (closed) return;
        let p;
        try {
            p = await builders.buildTypedProxy('de.bmw.' + row[0], '1');
            if (closed) return closeProxy(p);
            proxies.add(p);
            await p.init();
            if (closed) return;
            await p.waitUntilAvailable();
        } catch (_) {
            if (proxies.delete(p)) closeProxy(p);
            retry(n => connect(row,n),attempt);
            return;
        }
        if (!closed) row.slice(1).forEach(name => {
            try { observe(p[name],name); } catch (_) { /* optional field unavailable */ }
        });
    }
    (rows || subscriptions).forEach(row => setImmediate(() => connect(row,0)));
    return () => {
        if (closed) return;
        closed = true;
        retries.forEach(clearTimeout);
        retries.clear();
        timers.forEach(clearInterval);
        unsubscribe.forEach(remove => remove());
        proxies.forEach(closeProxy);
        proxies.clear();
    };
}

function watchMsa(builders, receive) {
    return watch(builders,receive,0,[['infotainment.vehicle.CDS2','statusPushButtonMSA2']]);
}

module.exports = { Readings, watch, watchMsa, clock };
