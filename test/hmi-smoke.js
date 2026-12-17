'use strict';

// Runs without an SDK, including on the head unit's Node generation.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const root = path.join(__dirname, '../apps/yan_smart_cluster');
const desc = require('../apps/yan_smart_cluster/package/rhmiData/application.json');
const ui = require('../apps/yan_smart_cluster/package/rhmiData/uiDescriptions/ID7/uiDescription.json');
const uuid = desc.application.entryPoints[0].uuid;
const manifest = require('../apps/yan_smart_cluster/package/manifest.json');
const cells = {}, values = {};
let app, opened, available, count = 0;
const tick = () => new Promise(r => setImmediate(r));

class OnlineApp extends EventEmitter {
    constructor() {
        super();
        app = this;
        this.appDescription = desc;
        this.startReason = 'ENTRY_POINT';
        this.rhmiApplication = Object.assign(new EventEmitter(), {
            getByName: name => cells[name],
            mapEntryState: (id, state) => {
                assert.strictEqual(id, uuid);
                assert.strictEqual(state, cells.ST_X7);
            },
            openEntryState: id => { opened = id; }
        });
    }
    start() { this.emit('initialized'); return Promise.resolve(); }
    getLastExecutedEntryPointUuid() { return uuid; }
    getEntryPoints() {
        return [{ init() {}, getDescription: () => ({uuid}), setAvailability(v) { available = v; } }];
    }
    registerActive() {}
    registerHmiVisible() {}
    registerInactive() {}
    unregisterHmiVisible() {}
    initialized() {}
}

const builders = {
    async buildTypedProxy(iface, instance) {
        assert.strictEqual(instance, '1');
        const proxy = { init() { count++; }, waitUntilAvailable() {}, shutdown() { count--; } };
        const data = {
            statusGearboxDrive: { statusActualStageDrive: 'P' },
            DataPowerTrain2: { statusGearSelectionDrive: 3 },
            statusCarSpeed2: { speedVehicleCentreOfGravity: 0 },
            statusEngineTemperature: { temperatureEngineDrive: 117, temperatureEngineOilDrive: 93 },
            basicDataSet: { valueTemperatureTransmissionOil: 99 }
        };
        const attrs = manifest.proxies[iface].attributes ||
            { statusDayNightChangeOver:'rs', statusNewCurrentUnitsStatusExt:'rs' };
        Object.keys(attrs).forEach(k => {
            const eventOnly = ['statusGearboxDrive', 'DataPowerTrain2', 'basicDataSet'].includes(k);
            assert.strictEqual(attrs[k], eventOnly ? 's' : 'rs');
            proxy[k] = eventOnly ? { subscribe(cb) { cb(data[k]); } } :
                { subscribe() {}, getValue: () => Promise.resolve(data[k]) };
        });
        return proxy;
    }
};

async function smoke() {
    const original = process.cwd();
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'x7-test-'));
    process.chdir(dir);
    process.on('exit', () => {
        process.chdir(original);
        for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir,name));
        fs.rmdirSync(dir);
    });
    const state = ui.containers['1'];
    cells[state.name] = Object.assign(new EventEmitter(), { updateResources() {} });
    Object.keys(state.components).forEach(id => {
        const c = state.components[id];
        cells[c.name] = Object.assign(new EventEmitter(), {
            getId: () => Number(id),
            setValue: (row, field, text) => { values[c.name] = text; }
        });
    });
    const code = fs.readFileSync(path.join(root,'src/main.js'),'utf8');
    const imports = {
        'oap-sdk/src/core/OnlineApp.js': OnlineApp,
        'oap-sdk/src/someip/someipBuilders': builders
    };
    new Function('require',code)(name => imports[name] || require(path.join(root,'src',name)));
    await tick();
    assert.strictEqual(available,'ENABLED');
    assert.strictEqual(opened,uuid);
    assert.strictEqual(count,0);
    assert.strictEqual(values.master,'Включить Smart Cluster');
    for (const component of Object.values(state.components)) {
        if (component.type !== 'title') assert.ok(values[component.name],component.name);
        if (component.type === 'button') assert.strictEqual(cells[component.name].listenerCount('action'),1);
    }
    cells.master.emit('action');
    app.rhmiApplication.emit('userEvent',{ eventType:'ACTION',sourceId:cells.master.getId() });
    await tick();
    await tick();
    assert.strictEqual(count,7);
    app.x7.check();
    await tick();
    assert.ok(values.park.includes('Селектор P'));
    assert.ok(values.oil.includes('45 °C'));
    assert.ok(values.coolant.includes('69 °C'));
    assert.ok(values.atf.includes('нет данных'));
    cells.ST_X7.emit('visible',{ visible:0 });
    await tick();
    assert.strictEqual(count,0);
    cells.ST_X7.emit('visible',{ visible:1 });
    await tick();
    assert.strictEqual(values.master,'Включить Smart Cluster');
    console.log('RHMI smoke OK',process.version);
}
smoke().catch(e => { console.error(e); process.exit(1); });
