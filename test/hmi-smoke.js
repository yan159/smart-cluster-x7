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
let app, opened, available, count = 0, startup = 'ENTRY_POINT', headless = false, layers = 0;
const tick = () => new Promise(r => setImmediate(r));

class OnlineApp extends EventEmitter {
    constructor() {
        super();
        app = this;
        this.appDescription = desc;
        this.startReason = startup;
        this.rhmiApplication = headless ? null : Object.assign(new EventEmitter(), {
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
            statusPushButtonMSA2: { statusFunctionMSA: 1 },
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
    const boot = () => {
        Object.keys(cells).forEach(name => cells[name].removeAllListeners());
        new Function('require',code)(name => imports[name] || require(path.join(root,'src',name)));
        app.x7.service.start = (rows, fail, shown) => {
            layers++;
            setImmediate(shown);
            return () => { layers--; };
        };
    };
    const settle = async () => { await tick(); await tick(); await tick(); };
    assert.strictEqual(require(path.join(root,'package/package.json')).mguAppStartType,'autostart');
    boot();
    await tick();
    assert.strictEqual(available,'ENABLED');
    assert.strictEqual(opened,uuid);
    assert.strictEqual(count,0);
    assert.strictEqual(values.master,'Включить Smart Cluster');
    for (const component of Object.values(state.components)) {
        if (component.type !== 'title') assert.ok(values[component.name],component.name);
        if (component.type === 'button') assert.strictEqual(cells[component.name].listenerCount('action'),1);
    }
    // Returning from a popup can restore only the stack, without a new visible event.
    app.rhmiApplication.emit('applicationStackChanged',{ROOT_APP:[1]});
    app.rhmiApplication.emit('applicationStackChanged',{OVERLAY:[3]});
    app.rhmiApplication.emit('applicationStackChanged',{ROOT_APP:[1]});
    await tick();
    assert.strictEqual(app.foregroundX7,true);
    app.emit('changeVisibility',{visible:false});
    app.registerHmiVisible = () => Promise.reject(new Error('status reporting unavailable'));
    app.emit('changeVisibility',{visible:true});
    await settle();
    assert.strictEqual(app.foregroundX7,true);
    app.emit('changeVisibility',{visible:false});
    cells.master.emit('action');
    app.rhmiApplication.emit('userEvent',{ eventType:'ACTION',sourceId:cells.master.getId() });
    await tick();
    await tick();
    assert.strictEqual(values.master,'Выключить Smart Cluster');
    assert.strictEqual(count,7);
    app.x7.check();
    await tick();
    assert.ok(values.park.includes('Селектор P'));
    assert.ok(values.oil.includes('45 °C'));
    assert.ok(values.coolant.includes('69 °C'));
    assert.ok(values.atf.includes('ждем изменения'));
    assert.ok(values.parkReport.includes('Вкл'));
    assert.ok(values.stopTimer.includes('Выкл'));
    assert.ok(values.restartMl.includes('1,0 мл'));
    cells.restartMl.emit('action');
    await settle();
    assert.ok(values.restartMl.includes('1,1 мл'));
    assert.ok(values.fuelBar.includes('Выкл'));
    assert.ok(values.barPosition.includes('Снизу'));
    assert.ok(values.barStyle.includes('Как сейчас'));
    for (const name of ['M Performance','Тонкая линия','Два крыла']) {
        delete app.presses.barStyle;
        cells.barStyle.emit('action');
        await settle();
        assert.ok(values.barStyle.includes(name));
    }
    assert.strictEqual(app.x7.p.fuelBar,false);
    assert.strictEqual(app.x7.p.stopTimer,false);
    cells.fuelBar.emit('action');
    cells.barCounter.emit('action');
    cells.barPosition.emit('action');
    await settle();
    assert.ok(values.fuelBar.includes('Вкл'));
    assert.ok(values.flowTest.includes('4456'));
    assert.ok(values.barCounter.includes('БК 2'));
    assert.ok(values.barPosition.includes('Сверху'));
    assert.strictEqual(count,7); // no engine speed, no diagnostic proxy
    assert.ok(values.replaceMap.includes('Выкл'));
    cells.replaceMap.emit('action');
    await settle();
    assert.ok(values.replaceMap.includes('Вкл'));
    assert.ok(values.layout.includes('По углам'));
    cells.size.emit('action');
    cells.opacity.emit('action');
    cells.position.emit('action');
    await tick();
    assert.ok(values.size.includes('Крупный'));
    assert.ok(values.opacity.includes('80 %'));
    assert.ok(values.position.includes('Вверху слева'));
    for (let i=0;i<4;i++) {
        delete app.presses.theme;
        cells.theme.emit('action');
        await settle();
    }
    assert.ok(values.theme.includes('M Performance'));
    assert.ok(values.position.includes('Слева'));
    cells.summary.emit('action');
    await tick();
    assert.strictEqual(values.summary,'Нет поездки в D');
    cells.ST_X7.emit('visible',{ visible:0 });
    await tick();
    assert.strictEqual(count,7);
    assert.strictEqual(layers,1);
    cells.ST_X7.emit('visible',{ visible:1 });
    await tick();
    assert.strictEqual(values.master,'Выключить Smart Cluster');
    app.x7.disable();
    await settle();
    assert.strictEqual(count,0);
    assert.strictEqual(layers,0);

    // A saved entry point must never steal focus on a background start.
    startup = 'AUTOSTART';
    opened = null;
    boot();
    await settle();
    assert.strictEqual(opened,null);
    assert.strictEqual(app.x7.p.replaceMap,true);
    assert.strictEqual(app.x7.p.restartMl,1.1);
    assert.strictEqual(app.x7.p.fuelBar,true);
    assert.strictEqual(app.x7.p.barPosition,'top');
    assert.strictEqual(app.x7.p.barStyle,'wings');
    assert.strictEqual(app.x7.p.barCounter,'bc2');
    assert.strictEqual(app.x7.p.comfortLook.size,172);
    assert.strictEqual(app.x7.p.comfortLook.theme,'M Performance');
    assert.strictEqual(app.x7.p.comfortLook.positions.OIL,1);
    assert.strictEqual(app.x7.p.sportLook.size,148);
    assert.strictEqual(count,7);
    assert.strictEqual(layers,1);
    app.rhmiApplication.emit('restoreHmi');
    app.emit('changeVisibility',{visible:false});
    await settle();
    assert.strictEqual(count,7);
    app.x7.disable();
    await settle();
    headless = true;
    boot();
    await settle();
    assert.strictEqual(count,7);
    assert.strictEqual(layers,1);
    app.x7.press('master');
    await settle();
    assert.strictEqual(layers,0);
    assert.strictEqual(count,0);
    boot();
    await settle();
    assert.strictEqual(count,0);
    assert.strictEqual(layers,0);
    assert.strictEqual(app.x7.interval,undefined);

    // The tile may be tapped before background initialization has finished.
    headless = false;
    opened = null;
    boot();
    app.emit('entryPointExecute',uuid);
    await settle();
    assert.strictEqual(opened,uuid);
    assert.strictEqual(count,0);
    assert.ok(values.park.includes('первую строку'));
    app.emit('changeVisibility',{visible:0});
    app.rhmiApplication.emit('userEvent',{eventType:'ACTION',sourceId:'011'});
    await settle();
    assert.strictEqual(values.master,'Выключить Smart Cluster');
    assert.strictEqual(count,7);
    cells.stopTimer.emit('action');
    await settle();
    app.x7.check();
    await settle();
    assert.ok(values.stopTimer.includes('Вкл'));
    assert.ok(values.stopInfo.includes('MSA    Вкл'));
    assert.strictEqual(count,8);
    app.emit('error',new Error('service lost'));
    await settle();
    assert.strictEqual(count,0);
    assert.strictEqual(layers,0);
    assert.ok(values.status.includes('Ошибка iDrive'));
    assert.strictEqual(values.master,'Включить Smart Cluster');
    app.endingX7 = true;
    app.presses = {};
    cells.master.emit('action');
    await settle();
    assert.strictEqual(count,0);
    console.log('RHMI, autostart and persisted OFF OK',process.version);
}
smoke().catch(e => { console.error(e); process.exit(1); });
