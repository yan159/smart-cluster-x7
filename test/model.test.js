'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Model = require('../apps/yan_smart_cluster/src/model.js');
const profile = require('../apps/yan_smart_cluster/src/profile.js');
const Session = require('../apps/yan_smart_cluster/src/session.js');
const { Readings } = require('../apps/yan_smart_cluster/src/signals.js');

function rig(t) {
    let time = 0, receive;
    const h = { opens: 0, drops: 0, watches: 0 };
    h.s = new Session({}, view => { h.view = view; }, {
        now: () => time,
        watch: (_, cb) => { receive = cb; h.watches++; return () => { h.watches--; }; },
        start: (read, fail, shown, path, session) => {
            h.session = session;
            h.opens++;
            h.read = read;
            h.fail = fail;
            h.shown = shown;
            return () => { h.drops++; };
        }
    });
    h.add = (k,v) => receive(k,v,time);
    h.wait = ms => { time += ms; h.s.check(); };
    h.drive = (gear,kmh) => {
        h.add('statusGearboxDrive', { statusActualStageDrive: gear });
        h.add('statusCarSpeed2', { speedVehicleCentreOfGravity: kmh*64 });
    };
    h.temps = (oil,water) => h.add('statusEngineTemperature',
        { temperatureEngineOilDrive: oil+48, temperatureEngineDrive: water+48 });
    h.s.enable();
    h.drive('P',0);
    t.after(() => h.s.disable());
    return h;
}

test('Cold start: strict five seconds per sensor, warm start stays empty in warm-up mode', t => {
    const h = rig(t);
    h.s.press('temperatures');
    h.temps(40,50);
    assert.equal(h.read().length,2);
    for (let i=0; i<7; i++) {
        h.wait(1000);
        h.drive('P',0);
        h.temps(i===0 ? 80 : 81, 75);
        assert.equal(h.read().length, i===6 ? 1 : 2);
    }
    assert.equal(h.read()[0][0],'H2O');
    h.s.disable();
    h.s.enable();
    h.drive('P',0);
    h.temps(90,90);
    assert.equal(h.s.stopLayer,null);
    h.s.press('temperatures');
    assert.equal(h.s.stopLayer,null);
    h.s.press('temperatures');
    assert.equal(h.read().length,2);
});

test('A sample gap and equality reset the pending warm-up timer', () => {
    const m = new Model(), p = profile.normalize({enabled:true,temperatures:'warmup'});
    const step = (t,v) => {
        const data = {ready:true, time:{oil:t},oil:v};
        m.update(data,p);
        return m.auto(data,p).length;
    };
    for (const [at,v] of [[0,50],[1000,81],[3000,81],[5000,81],[6000,80],[7000,81],
        [11000,81],[13000,81],[15000,81],[15999,81]]) assert.equal(step(at,v),1);
    assert.equal(step(16000,81),0);
});

test('Atomic profile persists only preferences and recovers from corrupt data', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'x7-'));
    t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
    const store = profile.storage(dir);
    const p = store.load();
    profile.next(p,'enabled');
    profile.next(p,'oilLimit');
    p.rawSpeed = 12;
    assert.equal(store.save(p),true);
    assert.equal(store.load().oilLimit,85);
    assert.equal(store.load().enabled,true);
    assert.equal(store.load().rawSpeed,undefined);
    fs.writeFileSync(path.join(dir,'x7-profile.json'),'{');
    assert.deepEqual(store.load(),profile.normalize());
});

test('Settings are locked without P, master always stops, failed map waits for fresh samples', t => {
    const h = rig(t);
    h.temps(50,60);
    const old = h.read;
    h.fail('busy');
    h.wait(4100);
    h.drive('P',0);
    assert.equal(h.opens,1);
    h.temps(55,63);
    assert.equal(h.opens,2);
    assert.deepEqual(old(),[]);
    h.drive('D',5);
    h.s.press('oilLimit');
    assert.equal(h.s.p.oilLimit,80);
    h.s.press('master');
    h.wait(5000);
    assert.equal(h.watches,0);
    assert.equal(h.opens,h.drops);
});

test('Layouts keep each corner fixed and leave the map center clear', () => {
    const strip = require('../apps/yan_smart_cluster/src/strip.js');
    for (const layout of ['top','left','corners']) {
        const items = ['OIL','H2O','ATF'].map(k => [k,'105°C',1,'done',false,layout]);
        const boxes = strip.layout(items);
        assert.equal(boxes.length,layout === 'top' ? 1 : 3);
        for (const b of boxes) {
            assert.ok(b.x >= 284 && b.y >= 24 && b.x+b.w <= 766 && b.y+42 <= 380);
            assert.ok(b.x+b.w <= 432 || b.y+42 <= 66 || b.x >= 618);
            assert.equal(strip.draw(b.items,b.w).length,b.w*42*4);
        }
        if (layout !== 'top') assert.deepEqual(strip.layout(items.slice(1)),boxes.slice(1));
    }
});

test('Selection survives parking and stops on conflicting signals', t => {
    const h = rig(t);
    h.temps(48,60);
    h.drive('D',1);
    assert.equal(h.read().length,2);
    h.drive('P',0);
    assert.equal(h.watches,1);
    h.drive('D',24);
    h.add('DataPowerTrain2',{statusGearSelectionDrive:'_3'});
    assert.equal(h.read().length,2);
    h.add('DataPowerTrain2',{statusGearSelectionDrive:'R'});
    assert.equal(h.s.stopLayer,null);
    h.add('DataPowerTrain2',{statusGearSelectionDrive:5});
    assert.equal(h.read().length,2);
    h.drive('P',0);
    h.add('DataPowerTrain2',{statusGearSelectionDrive:3});
    assert.equal(h.s.p.enabled,true);
    assert.equal(h.watches,1);
});

test('Fresh gear without speed cannot permit moving or parked overlays', () => {
    const r = new Readings(), m = new Model(), p = profile.normalize();
    r.receive('statusCarSpeed2',{speedVehicleCentreOfGravity:64},0);
    r.receive('DataPowerTrain2',{statusGearSelectionDrive:5},2400);
    r.receive('statusEngineTemperature',{temperatureEngineDrive:88},2400);
    const d = r.read(2500);
    m.update(d,p);
    assert.deepEqual(m.auto(d,profile.normalize({enabled:true})),[]);
});

function sportInputs(h) {
    h.add('statusNewCurrentUnitsStatusExt',{unitOfMeasurementAirPressure:'BAR'});
    h.add('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:12000});
    h.add('statusActualValueTorque2',{actualValueTorqueCrankshaft:3047});
    h.add('statusSwitchDriveDynamicSport2',{displayBoostPressure:124});
    h.add('statusFESVehicleDynamicSwitchHMI',{actualValueModeDrivingExperience:'SPORT_DYNAMIC'});
}

test('Warm-up precedes Sport, units convert, toggles apply and leaving Sport clears its layer', t => {
    const h = rig(t);
    h.temps(50,60);
    sportInputs(h);
    h.drive('D',22);
    assert.equal(h.read()[0][0],'OIL');
    h.drive('P',0);
    h.s.press('temperatures');
    h.s.press('temperatures');
    assert.equal(h.s.stopLayer,null);
    h.drive('D',21);
    assert.deepEqual(h.read().map(x => x[1]),['1.24bar','157kW','500Nm']);
    h.add('statusFESVehicleDynamicSwitchHMI',{actualValueModeDrivingExperience:4});
    assert.equal(h.s.stopLayer,null);
    h.drive('P',0);
    h.s.press('units');
    h.s.press('boost');
    h.drive('D',10);
    h.add('statusFESVehicleDynamicSwitchHMI',{actualValueModeDrivingExperience:2});
    assert.deepEqual(h.read().map(x => x[1]),['214PS','500Nm']);
    h.wait(2000);
    h.drive('D',12);
    h.wait(500);
    assert.equal(h.s.stopLayer,null);
});

test('Bad units, stale pressure, sentinel values and mismatched RPM never create readings', () => {
    const r = new Readings();
    const add = (k,v) => r.receive(k,v,0);
    add('statusSwitchDriveDynamicSport2',{displayBoostPressure:145});
    assert.equal(r.read(0).boost,null);
    add('statusNewCurrentUnitsStatusExt',{unitOfMeasurementAirPressure:3});
    assert.equal(r.read(0).boost.toFixed(2),'1.00');
    add('statusDayNightChangeOver',{dayNightChangeOver:'NACHT'});
    assert.equal(r.read(0).night,true);
    add('statusActualValueTorque2',{actualValueTorqueCrankshaft:4095});
    assert.equal(r.read(0).torque,null);
    add('statusActualValueTorque2',{actualValueTorqueCrankshaft:2600});
    r.receive('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:8000},1000);
    assert.equal(r.read(1000).power,null);
    assert.equal(r.read(3000).boost,null);
    assert.equal(r.read(3000).night,false);
});

test('City and highway are independent and unsupported BC units are omitted', () => {
    const r = new Readings(), m = new Model(), p = profile.normalize();
    const trip = {speedAverage1BC1:461, consumptionAverage1BC1:104,
        statusUnitOfMeasurementSpeedBC:'KM_S_H__KM',statusUnitOfMeasurementConsumptionBC:1};
    r.receive('statusBordcomputerAverage',trip,0);
    r.receive('statusRangeTankStatus',{range:475},0);
    const d = r.read(0);
    p.base = 'city';
    assert.deepEqual(m.normal(d,p),[]);
    p.highway = true;
    assert.deepEqual(m.normal(d,p),[]);
    p.city = true;
    assert.deepEqual(m.normal(d,p).map(x=>x[1]),['46km/h','10.4L/100']);
    p.fuel = false;
    assert.equal(m.normal(d,p).length,1);
    p.base = 'highway';
    p.city = false;
    assert.deepEqual(m.normal(d,p).map(x=>x[1]),['475km']);
    assert.deepEqual(m.normal(r.read(2500),p),[]);
    r.receive('statusBordcomputerAverage',Object.assign({},trip,
        {statusUnitOfMeasurementSpeedBC:2,statusUnitOfMeasurementConsumptionBC:3}),1);
    assert.equal(r.read(1).avg,null);
    assert.equal(r.read(1).fuel,null);
});

test('Highway transition needs uninterrupted speed above 90 for 120 s and below 70 for 180 s', () => {
    const m = new Model(), p = profile.normalize({ enabled:true, highway:true, switching:true });
    let t = 0;
    const tick = (kmh, n=1, step=1000) => {
        for (let i=0; i<n; i++) m.updateRoad({gear:'D', kmh, time:{kmh:t+=step}},p);
    };
    tick(95,119);
    tick(90);
    tick(99,119);
    assert.equal(m.road,false);
    tick(99,1,2600);
    assert.equal(m.road,false);
    tick(95,120);
    assert.equal(m.road,true);
    tick(65,180);
    assert.equal(m.road,true);
    tick(70);
    tick(66,181);
    assert.equal(m.road,false);
    tick(99,121);
    assert.equal(m.road,true);
    p.highway = false;
    tick(98);
    assert.equal(m.road,false);
});

test('Every generated RHMI row is bound, has a label and a matching ID7 type', () => {
    const ui = require('../apps/yan_smart_cluster/package/rhmiData/uiDescriptions/ID7/uiDescription.json');
    let rows;
    const s = new Session({},v=>{rows=v;},{now:()=>0});
    s.check();
    const names = Object.values(ui.containers['1'].components).filter(c=>c.type!=='title').map(c=>c.name);
    assert.deepEqual(Object.keys(rows).sort(),names.sort());
    assert.ok(Object.values(rows).every(v=>typeof v==='string' && v.length));
});

test('Migrate only an explicitly enabled automatic profile. Preserve OFF and choices', () => {
    assert.equal(profile.normalize({auto:true,resume:true}).enabled,true);
    assert.equal(profile.normalize({auto:true,resume:false}).enabled,false);
    assert.equal(profile.normalize({auto:false,resume:true}).enabled,false);
    assert.equal(profile.normalize({enabled:false,auto:true,resume:true}).enabled,false);
    assert.equal(profile.normalize({warmup:false}).temperatures,'off');
    assert.equal(profile.normalize({}).temperatures,'always');
    assert.equal(profile.normalize({enabled:'true'}).enabled,false);
});

test('Start view follows fresh temperatures only and the first map survives reconnects', t => {
    const h = rig(t);
    h.temps(60,61);
    const first = h.session;
    assert.equal(first.seen,false);
    assert.deepEqual(h.read('center').map(r => r[1]),['60°C','61°C']);
    h.shown('center');
    h.wait(200);
    assert.match(h.view.status,/центру/);
    h.drive('R',0);
    assert.equal(h.s.stopLayer,null);
    h.drive('P',0);
    first.onMap();
    assert.equal(h.s.mapSeen,false);
    h.session.onMap();
    assert.deepEqual(h.read('center'),[]);
    h.shown('map');
    h.fail('lost');
    h.wait(4100);
    h.drive('P',0);
    assert.equal(h.s.stopLayer,null);
    h.temps(70,71);
    assert.equal(h.session.seen,true);
    assert.equal(h.session.parked(),true);
    assert.equal(h.read('center')[0][1],'70°C');
    const pending = h.session;
    h.drive('D',0);
    assert.equal(pending.parked(),false);
    assert.equal(h.session.parked(),false);
    assert.deepEqual(h.read('center'),[]);
    assert.equal(h.read('map')[0][1],'70°C');
    h.s.press('master');
    assert.deepEqual(h.read('map'),[]);
    assert.equal(h.watches,0);
});

test('City speed uses a separate drive clock including stops. Parking summary is local and optional', t => {
    const h = rig(t);
    h.s.press('speedSource');
    h.s.press('base');
    h.s.press('city');
    h.s.press('temperatures');
    h.s.press('temperatures');
    h.drive('D',36);
    for (let i=1;i<=20;i++) {
        h.wait(1000);
        h.drive('D',i < 10 ? 36 : 0);
        h.wait(0);
        if (i===9) assert.equal(h.s.model.trip.average(),null);
    }
    assert.deepEqual(h.read('map').map(x=>x[1]),['17km/h']);
    assert.deepEqual(h.read('center'),[]);
    h.s.press('summary');
    assert.equal(h.s.summaryOpen,false);
    h.drive('P',0);
    h.s.press('summary');
    assert.match(h.view.summary,/0.09[5]? км|0.10 км/);
    assert.match(h.view.summary,/0:20    17 км\/ч/);
    assert.equal(h.s.stopLayer,null);
    h.wait(150);
    h.drive('D',12);
    assert.equal(h.s.model.trip.km,0);
    assert.equal(h.s.summaryOpen,false);
    h.s.press('master');
    assert.equal(h.s.model.trip.elapsed,0);
});

test('Partial trip never substitutes BC speed or fills a telemetry gap', () => {
    const m = new Model(), p = profile.normalize({enabled:true,city:true,base:'city',speedSource:'drive'});
    const step = (at,speed,gear='D') => {
        const data = {gear,kmh:speed,ready:gear==='P',avg:77,time:{kmh:at,trip:at}};
        m.update(data,p);
        return m.normal(data,p);
    };
    for (let t=0;t<=11000;t+=1000) step(t,72);
    assert.equal(step(11000,72)[0][1],'72km/h');
    assert.deepEqual(step(13500,72),[]);
    assert.equal(m.trip.elapsed,11000);
    assert.deepEqual(step(14500,72),[]);
    assert.equal(m.trip.elapsed,12000);
    step(15500,0,'P');
    assert.match(m.trip.summary(),/Часть/);
    step(16000,45);
    assert.equal(m.trip.partial,false);
    assert.equal(m.trip.elapsed,0);
});

test('A constant ATF field is reported only as pending until a change', t => {
    const h = rig(t);
    const sample = raw => {
        h.add('basicDataSet',{valueTemperatureTransmissionOil:raw});
        h.wait(200);
        return h.view.atf;
    };
    assert.match(sample(255),/нет данных/);
    assert.match(sample(70),/ждем изменения/);
    assert.match(sample(70),/ждем изменения/);
    assert.match(sample(71),/23 °C/);
    h.wait(2500);
    assert.match(h.view.atf,/нет данных/);
});

test('BMW warm-up is opt-in, local and restricted to a fresh P at zero', t => {
    const h = rig(t);
    h.temps(60,59);
    assert.equal(profile.normalize({enabled:true}).replaceMap,false);
    assert.equal(profile.normalize({replaceMap:'true'}).replaceMap,false);
    assert.equal(h.session.replace(),false);
    h.s.press('replaceMap');
    assert.equal(h.session.replace(),true);
    assert.equal(h.s.p.layout,'corners');
    assert.match(h.view.replaceMap,/Вкл/);
    assert.equal(h.read('replacement').length,2);
    h.shown('replacement');
    h.wait(200);
    assert.match(h.view.status,/вместо карты BMW/);
    const old = h.session;
    const drops = h.drops;
    h.drive('D',0);
    assert.equal(h.drops,drops+1);
    assert.equal(old.replace(),false);
    assert.equal(h.read('replacement').length,0);
    h.s.press('replaceMap');
    assert.equal(h.s.p.replaceMap,true);
    h.drive('P',0);
    assert.equal(h.session.replace(),true);
    h.read('replacement');
    h.drive('P',1);
    assert.equal(h.s.stopLayer,null);
    h.drive('P',0);
    assert.equal(h.read('replacement').length,2);
    h.wait(2500);
    assert.equal(h.s.stopLayer,null);
    assert.equal(h.session.replace(),false);
});

test('Always never holds BMW after heating. A live video gets corner widgets', t => {
    const h = rig(t);
    h.temps(55,60);
    h.s.press('replaceMap');
    assert.equal(h.read('replacement').length,2);
    const session = h.session;
    for (let i=0; i<6; i++) {
        h.wait(1000);
        h.drive('P',0);
        h.temps(82,87);
        if(i<5) assert.equal(session.replace(),true);
    }
    assert.equal(session.replace(),false);
    h.wait(200);
    assert.equal(h.session.replace(),false);
    h.session.onMap();
    assert.equal(h.read('replacement').length,0);
    assert.deepEqual(h.read('map').map(c=>c[5]),['corners','corners']);
    h.s.press('replaceMap');
    assert.equal(h.s.p.replaceMap,false);
});

test('Hot start, disabled temperatures and master OFF never request a replacement', t => {
    const h = rig(t);
    h.temps(90,99);
    h.s.press('replaceMap');
    assert.equal(h.session.replace(),false);
    h.s.press('temperatures');
    h.s.press('temperatures');
    assert.equal(h.s.stopLayer,null);
    h.s.press('reset');
    assert.equal(h.s.p.replaceMap,false);
    h.s.press('master');
    assert.equal(h.session.replace(),false);
});

test('Sport row distinguishes missing signal, warm-up priority, parking and unavailable metrics', t => {
    const h = rig(t);
    h.temps(60,61);
    h.wait(200);
    assert.match(h.view.sport,/Нет сигнала/);
    sportInputs(h);
    h.wait(200);
    assert.match(h.view.sport,/прогрев/);
    h.s.press('temperatures');
    h.s.press('temperatures');
    assert.match(h.view.sport,/только в D/);
    h.drive('D',12);
    h.wait(200);
    assert.match(h.view.sport,/Активен$/);
    h.wait(2600);
    h.drive('D',0);
    h.add('statusFESVehicleDynamicSwitchHMI',{actualValueModeDrivingExperience:1});
    h.wait(200);
    assert.match(h.view.sport,/Нет свежих/);
});

test('Parked signal check uses cached readings, never opens extra connections or stores a page', t => {
    const h = rig(t);
    h.temps(60,59);
    h.add('basicDataSet',{valueTemperatureTransmissionOil:90});
    h.add('statusFESVehicleDynamicSwitchHMI',{actualValueModeDrivingExperience:63});
    const before = JSON.stringify(h.s.p);
    const advance = () => { h.s.press('health'); return h.view.health; };
    assert.match(advance(),/Масло +60 °C/);
    assert.match(advance(),/Антифриз +59 °C/);
    assert.match(advance(),/ждем изменения/);
    assert.match(advance(),/нет данных/);
    assert.match(h.view.sport,/Нет сигнала/);
    sportInputs(h);
    assert.match(advance(),/1.24 бар/);
    assert.match(advance(),/157 кВт/);
    assert.match(advance(),/500 Нм/);
    h.add('statusDayNightChangeOver',{dayNightChangeOver:'NACHT'});
    assert.match(advance(),/ночь/);
    assert.match(advance(),/нет сигнала/);
    h.add('statusRangeTankStatus',{range:405});
    assert.match(advance(),/405 км/);
    h.wait(1500);
    h.drive('P',0);
    h.wait(1000);
    assert.match(h.view.health,/устарел/);
    assert.match(advance(),/Проверка данных/);
    assert.equal(JSON.stringify(h.s.p),before);
    assert.equal(h.watches,1);
    advance();
    h.drive('D',0);
    h.wait(200);
    assert.match(h.view.health,/Проверка данных/);
    assert.equal(h.s.healthPage,0);
});

test('An older notification cannot revert a newer gear or re-enable the parked layer', () => {
    const r = new Readings();
    r.receive('statusCarSpeed2',{speedVehicleCentreOfGravity:0},12);
    r.receive('statusGearboxDrive',{statusActualStageDrive:'D'},12);
    r.receive('statusGearboxDrive',{statusActualStageDrive:'P'},10);
    assert.equal(r.read(12).ready,false);
});

test('City and highway keep independent counters and never silently substitute the other one', t => {
    const h = rig(t);
    const bc = {speedAverage1BC1:623,consumptionAverage1BC1:95,speedAverage2BC2:443,
        consumptionAverage2BC2:112,statusUnitOfMeasurementSpeedBC:1,statusUnitOfMeasurementConsumptionBC:1};
    h.add('statusBordcomputerAverage',bc);
    h.add('statusRangeTankStatus',{range:512});
    h.s.press('base');
    h.s.press('city');
    h.s.press('cityCounter');
    assert.match(h.view.cityCounter,/БК 2/);
    assert.match(h.view.fuel,/БК 2 +11.2/);
    assert.deepEqual(h.read().map(x => x[1]),['44km/h','11.2L/100']);
    h.s.press('highway');
    h.s.press('base');
    assert.deepEqual(h.read().map(x => x[1]),['512km']);
    h.s.press('highwayFuel');
    assert.deepEqual(h.read().map(x => x[1]),['9.5L/100','512km']);
    assert.match(h.view.highwayFuel,/БК 1 +9.5/);
    h.s.press('highwayFuel');
    h.add('statusBordcomputerAverage',Object.assign({},bc,{consumptionAverage2BC2:65535}));
    assert.deepEqual(h.read().map(x => x[1]),['512km']);
    h.add('statusBordcomputerAverage',Object.assign({},bc,{statusUnitOfMeasurementConsumptionBC:2}));
    assert.deepEqual(h.read().map(x => x[1]),['512km']);
    h.add('statusBordcomputerAverage',bc);
    h.wait(2400);
    h.drive('P',0);
    h.add('statusRangeTankStatus',{range:510});
    h.wait(100);
    assert.deepEqual(h.read().map(x => x[1]),['510km']);
    h.s.press('reset');
    assert.equal(h.s.p.cityCounter,'bc1');
    assert.equal(h.s.p.highwayFuel,'off');
});

test('Automatic highway switch changes counter and returns to the selected city source', () => {
    const m = new Model(), p = profile.normalize({enabled:true,base:'city',city:true,highway:true,
        switching:true,avg:false,cityCounter:'bc2',highwayFuel:'bc1'});
    const step = (sec,kmh) => {
        const data = {gear:'D',kmh,fuel:8.5,fuel2:12.1,time:{kmh:sec*1000,trip:sec*1000}};
        m.update(data,p);
        return m.auto(data,p).map(x=>x[1]);
    };
    for(let i=0;i<120;i++) assert.deepEqual(step(i,95),['12.1L/100']);
    assert.deepEqual(step(120,95),['8.5L/100']);
    for(let i=121;i<=300;i++) assert.deepEqual(step(i,50),['8.5L/100']);
    assert.deepEqual(step(301,50),['12.1L/100']);
});

test('One ignition cycle from cold P to Waze, Sport, city, parking and master OFF', t => {
    const h = rig(t);
    for (const key of ['replaceMap','temperatures','base','city']) h.s.press(key);
    h.temps(60,61);
    assert.equal(h.session.replace(),true);
    assert.equal(h.read('replacement').length,2);
    h.shown('replacement');
    h.session.onMap();
    assert.deepEqual(h.read('map').map(row => row[5]),['corners','corners']);
    h.shown('map');
    for (let sec=0; sec<=5; sec++) {
        h.wait(1000);
        h.drive('D',32);
        sportInputs(h);
        h.temps(84,89);
        assert.equal(h.session.replace(),false);
        assert.equal(h.read('map')[0][3],sec < 5 ? 'done' : 'sport');
    }
    h.add('statusBordcomputerAverage',{speedAverage1BC1:342,consumptionAverage1BC1:108,
        statusUnitOfMeasurementSpeedBC:1,statusUnitOfMeasurementConsumptionBC:1});
    h.add('statusFESVehicleDynamicSwitchHMI',{actualValueModeDrivingExperience:4});
    assert.deepEqual(h.read('map').map(row=>row[1]),['34km/h','10.8L/100']);
    h.drive('R',0);
    assert.equal(h.s.stopLayer,null);
    h.drive('P',0);
    h.s.press('summary');
    assert.ok(h.s.summaryOpen);
    const old = h.read;
    h.s.press('master');
    assert.equal(h.watches,0);
    assert.equal(h.s.stopLayer,null);
    assert.deepEqual(old('map'),[]);
    assert.equal(h.s.p.enabled,false);
});

test('Heating estimates need a sustained rise and no gap. BMW is released before the map notice', t => {
    const h = rig(t);
    h.s.press('temperatures');
    h.s.press('replaceMap');
    for (let i=0;i<=30;i++) {
        h.drive('P',0);
        h.temps(45+Math.floor(i/5),50+Math.floor(i/5));
        h.wait(1000);
        if (i<30) assert.doesNotMatch(h.view.warmInfo,/примерно/);
    }
    assert.match(h.view.warmInfo,/примерно 3 мин/);
    const strip = require('../apps/yan_smart_cluster/src/strip');
    const rows = h.read('replacement');
    assert.equal(rows[0][6].eta,3);
    assert.equal(strip.draw(rows,400,120).length,400*120*4);
    h.wait(3000);
    h.drive('P',0);
    h.temps(70,75);
    assert.ok(!h.read('replacement')[0][6]);
    h.session.onMap();
    h.read('map');
    h.shown('map');
    for (let i=0;i<6;i++) {
        h.wait(1000); h.drive('P',0); h.temps(85,90);
    }
    assert.equal(h.session.replace(),false);
    assert.equal(h.read('map')[0][0],'WARM');
    assert.ok(strip.draw(h.read('map'),444).length);
    h.wait(5000);
    assert.equal(h.s.stopLayer,null);
});

test('Sport trend has thirty one-second bins, gaps stay empty and trip peaks reset at departure', t => {
    const h = rig(t);
    h.drive('D',30);
    for (let i=0;i<=32;i++) {
        h.drive('D',30);
        if (i !== 20) sportInputs(h);
        if (i===2) h.add('statusSwitchDriveDynamicSport2',{displayBoostPressure:210});
        h.wait(1000);
    }
    const power = h.read('map').find(row=>row[0]==='POWER');
    assert.equal(power[6].graph.length,30);
    assert.equal(power[6].graph[17],null);
    assert.ok(power[6].graph[29] > 0.5);
    h.drive('P',0);
    h.wait(200);
    assert.match(h.view.peaks,/157 кВт +500 Нм +2.10 бар/);
    h.s.press('graph');
    h.s.press('units');
    assert.match(h.view.peaks,/214 л.с./);
    h.drive('D',10);
    assert.deepEqual(h.s.model.trip.peaks,{});
    sportInputs(h);
    assert.equal(h.read('map').find(row=>row[0]==='POWER')[6],undefined);
});

test('Travel measures D distance and time, estimates range time only after five good minutes', () => {
    const m = new Model(), p = profile.normalize({enabled:true,base:'travel',rest:'60'});
    const step = (sec,speed=72) => {
        const data = {gear:'D',kmh:speed,range:360,time:{gear:sec*1000,kmh:sec*1000,trip:0,range:sec*1000}};
        m.update(data,p);
        return m.auto(data,p);
    };
    const strip = require('../apps/yan_smart_cluster/src/strip');
    for (let i=0;i<300;i++) assert.ok(step(i).length<3);
    const cards = step(300);
    assert.deepEqual(cards.map(row=>row[1]),['6.0km','0:05','5:00']);
    assert.ok(strip.draw(cards,444).length);
    p.endurance = false;
    assert.equal(step(301).length,2);
    for (let i=302;i<3600;i++) step(i);
    const message = step(3600);
    assert.equal(message[0][0],'REST');
    assert.ok(strip.draw(message,444).length);
    for (let i=3601;i<=3608;i++) step(i);
    assert.equal(step(3609)[0][0],'DIST');
    for (let i=3610;i<=4510;i++) step(i,0);
    assert.equal(m.trip.moving,0);
    assert.deepEqual(step(4520),[]);
    assert.equal(m.trip.remaining(200),null);
});

test('History is opt-in, parked once per trip, limited to ten summaries, clear needs confirmation', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'x7-trips-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const archive = require('../apps/yan_smart_cluster/src/history').storage(dir);
    const h = rig(t);
    h.s.archive = archive;
    function drive(kmh) {
        h.wait(100);
        h.drive('D',kmh);
        h.temps(85,90);
        sportInputs(h);
        h.wait(1000);
        h.drive('D',kmh);
        h.drive('P',0);
        h.wait(300);
    }
    drive(30);
    assert.deepEqual(fs.readdirSync(dir),[]);
    h.s.press('keepTrips');
    for (let i=1;i<=12;i++) drive(i*10);
    assert.equal(archive.read().length,10);
    assert.equal(archive.read()[0].km,120/3600);
    assert.equal(archive.read()[9].km,30/3600);
    assert.deepEqual(Object.keys(archive.read()[0]).sort(),['elapsed','km','partial','peaks','warm']);
    h.s.press('archive');
    assert.match(h.view.archive,/1\/10/);
    assert.match(h.view.status,/85 °C/);
    assert.match(h.view.park,/500 Нм/);
    h.s.press('archive');
    assert.match(h.view.archive,/2\/10/);
    h.s.press('keepTrips');
    drive(42);
    assert.equal(archive.read()[0].km,120/3600);
    assert.deepEqual(h.s.logs,[]);
    h.s.press('erase');
    assert.equal(archive.read().length,10);
    h.s.press('erase');
    assert.deepEqual(archive.read(),[]);
});

test('Comfort and Sport looks restore separately. Changing a parked profile does not change the car mode', t => {
    const h = rig(t);
    h.temps(50,45);
    h.s.press('size');
    h.s.press('opacity');
    h.s.press('position');
    h.s.press('widget');
    h.s.press('position');
    assert.deepEqual(h.s.p.comfortLook.positions,{H2O:1});
    h.s.press('editLook');
    assert.match(h.view.editLook,/Sport/);
    h.s.press('theme');
    h.s.press('size');
    h.s.press('size');
    assert.equal(h.read('map')[0][7].theme,'Classic');
    assert.equal(h.read('map')[0][7].size,172);
    assert.equal(h.read('map')[0][7].opacity,80);
    h.drive('D',30);
    sportInputs(h);
    assert.equal(h.read('map')[0][7].theme,'Minimal');
    assert.equal(h.read('map')[0][7].size,124);
    h.s.press('resetLook');
    assert.equal(h.s.p.sportLook.theme,'Minimal');
    assert.deepEqual(profile.normalize(JSON.parse(JSON.stringify(h.s.p))),h.s.p);
    h.drive('P',0);
    h.s.press('resetLook');
    assert.equal(h.s.p.sportLook.theme,'BMW M');
    assert.equal(h.s.p.comfortLook.opacity,80);
});

test('Parked report expires without taking focus and is revoked on gear change', t => {
    const h=rig(t);
    h.drive('D',36);
    sportInputs(h);
    h.temps(86,90);
    h.wait(1000);
    h.drive('D',36);
    h.drive('P',0);
    h.wait(200);
    assert.match(h.view.status,/Макс. масло/);
    assert.match(h.view.park,/500 Нм/);
    for (let i=0;i<12;i++) { h.drive('P',0); h.wait(1000); }
    assert.doesNotMatch(h.view.status,/Макс. масло/);
    h.s.press('summary');
    assert.match(h.view.status,/Макс. масло/);
    h.drive('R',0);
    h.wait(200);
    assert.doesNotMatch(h.view.status,/Макс. масло/);
    assert.equal(h.s.summaryOpen,false);
});

test('A missing sensor during the completion notice cancels it, as does a late cold ATF reading', () => {
    const p=profile.normalize({enabled:true}), m=new Model();
    function step(t,oil,atf) {
        m.update({ready:true,oil,atf,time:{oil:t,atf:t}},p);
        return m.notice(t,p);
    }
    step(0,40);
    for (let sec=1;sec<=5;sec++) assert.equal(step(sec*1000,82),false);
    assert.equal(step(6000,82),true);
    assert.equal(step(6100,null),false);
    assert.equal(step(6200,82,30),false);
});

test('Litres in the tank use the existing range message and never substitute a fuel estimate', () => {
    const r = new Readings();
    const read = (t,fuel) => {
        r.receive('statusRangeTankStatus',{range:512,fluidLevelFuelTank:fuel},t);
        return r.read(t);
    };
    for (const bad of [null,undefined,'42',42.5,-1,101,254,255,65535]) {
        const d = read(10,bad);
        assert.equal(d.tank,null);
        assert.equal(d.range,512);
    }
    for (const litres of [0,1,42,80]) assert.equal(read(20,litres).tank,litres);
    r.receive('statusRangeTankStatus',{fluidLevelFuelTank:48},30);
    assert.equal(r.read(31).tank,48);
    assert.equal(r.read(31).range,null);
    assert.equal(r.read(2530).tank,null);
});

test('Tank widget is optional, independently positioned, parked to edit, and shares the trip row', t => {
    const h = rig(t);
    const strip = require('../apps/yan_smart_cluster/src/strip');
    const status = {range:512,fluidLevelFuelTank:47};
    h.add('statusRangeTankStatus',status);
    h.add('statusBordcomputerAverage',{speedAverage1BC1:401,consumptionAverage1BC1:85,
        statusUnitOfMeasurementSpeedBC:1,statusUnitOfMeasurementConsumptionBC:1});
    h.s.press('city');
    h.s.press('base');
    assert.deepEqual(h.read('map').map(x=>x[0]),['SPEED','FUEL']);
    for(let i=0;i<10;i++) h.s.press('health');
    assert.match(h.view.health,/512 км +В баке 47 л/);
    h.s.press('tank');
    assert.match(h.view.tank,/47 л/);
    assert.deepEqual(h.read('map').map(x=>x[1]),['40km/h','8.5L/100','47L']);
    h.s.press('base');
    h.s.press('highway');
    h.s.press('highwayFuel');
    h.s.editor.widget = 'TANK';
    h.s.press('position');
    h.drive('D',45);
    h.s.press('tank');
    assert.equal(h.s.p.tank,true);
    const rows = h.read('map');
    assert.deepEqual(rows.map(x=>x[1]),['8.5L/100','512km','47L']);
    const boxes = strip.layout(rows,'map');
    assert.equal(boxes.length,3);
    assert.equal(boxes[2].x,322);
    for (const b of boxes) assert.equal(strip.draw(b.items,b.iw,b.ih).length,148*42*4);
    h.add('statusRangeTankStatus',{range:511});
    assert.deepEqual(h.read('map').map(x=>x[1]),['8.5L/100','511km']);
    h.drive('P',0);
    h.s.press('tank');
    h.add('statusRangeTankStatus',status);
    assert.deepEqual(h.read('map').map(x=>x[1]),['8.5L/100','512km']);
    assert.equal(h.watches,1);
});

test('Sport Pro adds signed acceleration and peak markers only after warm-up in D', t => {
    const h=rig(t);
    h.s.press('sportView');
    h.s.press('editLook');
    h.s.press('theme');
    h.s.press('theme');
    assert.match(h.view.theme,/M Sport/);
    h.temps(50,62);
    sportInputs(h);
    h.drive('D',20);
    h.wait(500);
    h.drive('D',26);
    assert.equal(h.read('map')[0][0],'OIL');
    h.drive('P',0);
    h.s.press('temperatures');
    h.s.press('temperatures');
    h.drive('D',20);
    sportInputs(h);
    assert.equal(h.read('map').length,3);
    h.wait(500);
    h.drive('D',26);
    const rows=h.read('map');
    assert.deepEqual(rows.map(x=>x[0]),['BOOST','POWER','TORQUE','LONG']);
    assert.equal(rows[3][1],'0.34g');
    assert.equal(rows[3][7].theme,'M Sport');
    assert.ok(rows[0][6].peak>0.48);
    assert.equal(rows[1][6].graph.length,30);
    h.wait(800);
    h.drive('D',18);
    assert.equal(h.read('map')[3][1],'-0.28g');
    h.s.press('sportView');
    assert.equal(h.s.p.sportView,'pro');
    h.drive('P',0);
    h.wait(200);
    assert.match(h.view.gPeaks,/0.34.*0.28/);
    h.drive('R',0);
    assert.deepEqual(h.read('map'),[]);
});

test('Dynamics uses valid RPM and actual gear, rejects gaps, huge jumps and stale G', t=>{
    const h=rig(t);
    h.s.press('sportView');
    h.s.press('sportView');
    h.drive('D',20);
    sportInputs(h);
    h.add('statusGearboxDrive',{statusActualStageDrive:4,statusActualGearDrive:'G4'});
    assert.deepEqual(h.read('map').map(x=>x[1]),['3000rpm','4']);
    h.wait(500); h.drive('D',200);
    assert.deepEqual(h.read('map').map(x=>x[0]),['RPM']);
    h.wait(500); h.drive('D',195);
    assert.equal(h.read('map')[1][1],'-0.28g');
    h.wait(1201);
    assert.deepEqual(h.read('map').map(x=>x[0]),['RPM']);
    h.drive('D',50);
    h.add('DataPowerTrain2',{statusGearSelectionDrive:'_6'});
    assert.deepEqual(h.read('map').map(x=>x[1]),['3000rpm','6']);
    h.add('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:65535});
    assert.deepEqual(h.read('map').map(x=>x[1]),['6']);
    h.add('statusGearboxDrive',{statusActualStageDrive:'R'});
    assert.deepEqual(h.read('map'),[]);
});

test('Diesel monitor follows selected view, priority, disabled values and freshness', t=>{
    const h=rig(t);
    for (let i=0;i<4;i++) h.s.press('base');
    assert.match(h.view.base,/Дизель/);
    h.temps(92,91);
    sportInputs(h);
    assert.deepEqual(h.read('map').map(x=>x[1]),['3000rpm','92°C','91°C']);
    h.s.press('dieselView');
    assert.deepEqual(h.read('map').map(x=>x[1]),['1.24bar','3000rpm','92°C']);
    h.s.press('boost');
    assert.deepEqual(h.read('map').map(x=>x[0]),['RPM','OIL']);
    h.drive('D',35);
    assert.deepEqual(h.read('map').map(x=>x[0]),['POWER','TORQUE']);
    h.drive('P',0);
    h.s.press('dieselView');
    h.s.press('tank');
    h.add('statusRangeTankStatus',{range:519,fluidLevelFuelTank:50});
    h.add('statusBordcomputerAverage',{consumptionAverage1BC1:89,statusUnitOfMeasurementConsumptionBC:1});
    h.wait(200);
    assert.deepEqual(h.read('map').map(x=>x[1]),['8.9L/100','50L','519km']);
    h.wait(2300); h.drive('P',0);
    assert.deepEqual(h.read('map'),[]);
    assert.match(h.view.dpfInfo,/недоступны/);
});

test('Manual DPF bookmark requires two parked presses and a fresh odometer, never infers regeneration',t=>{
    const h=rig(t);
    const odo = n => h.add('statusRangeTankStatus',{mileageKilometre:n});
    h.s.press('dpfSet'); h.s.press('dpfSet');
    assert.equal(h.s.p.dpfMark,null);
    odo(98000); h.s.press('dpfSet');
    assert.match(h.view.dpfSet,/Подтвердить/);
    h.drive('D',0); h.drive('P',0); h.s.press('dpfSet');
    assert.equal(h.s.p.dpfMark,null);
    h.s.press('dpfSet');
    assert.equal(profile.normalize(h.s.p).dpfMark,98000);
    odo(98132); h.wait(250);
    assert.match(h.view.dpfDistance,/132 км/);
    odo(97000); h.wait(250);
    assert.match(h.view.dpfDistance,/нет данных/);
    h.s.press('dpfClear'); h.wait(5500); h.drive('P',0);
    h.s.press('dpfClear');
    assert.equal(h.s.p.dpfMark,98000);
    h.s.press('dpfClear');
    assert.equal(h.s.p.dpfMark,null);
    assert.match(h.view.dpfInfo,/недоступны/);
});

test('Diesel runtime integrates observed RPM intervals only and stops with the master', t=>{
    const h=rig(t);
    const sample = (speed,rpm) => {
        h.drive(speed?'D':'P',speed);
        h.add('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:rpm*4});
    };
    sample(0,800);
    for (let i=0;i<61;i++) {h.wait(1000); sample(0,800);}
    assert.equal(h.s.model.engineTime,61000);
    assert.equal(h.s.model.standingTime,61000);
    h.wait(1000); sample(15,1250);
    assert.equal(h.s.model.engineTime,62000);
    assert.equal(h.s.model.standingTime,61000);
    h.wait(3000); sample(0,150);
    assert.equal(h.s.model.engineTime,62000);
    h.wait(300);
    assert.match(h.view.motorTime,/1 мин.*1 мин/);
    h.s.press('master');
    assert.equal(h.s.model.engineTime,0);
});

test('Automatic P overlay without an open menu or other widgets, once for 12 seconds',t=>{
    const h=rig(t);
    assert.equal(h.s.p.parkReport,true);
    assert.equal(h.s.menuVisible,false);
    assert.equal(h.opens,0);
    h.drive('D',36);
    for (let i=0;i<12;i++) {h.wait(1000);h.drive('D',36);}
    assert.equal(h.opens,0);
    h.drive('D',0);
    assert.equal(h.opens,0);
    h.drive('P',0);
    assert.equal(h.opens,1);
    assert.deepEqual(h.read('center'),[]);
    assert.deepEqual(h.read('replacement'),[]);
    assert.equal(h.session.replace(),false);
    const rows=h.read('map');
    assert.equal(rows[0][0],'TRIP');
    assert.deepEqual(rows[0][6],{distance:'0.12',time:'00:12',speed:'36',partial:false,stops:null});
    h.shown('map');
    for (let i=0;i<11;i++) {h.wait(1000);h.drive('P',0);}
    h.wait(999);
    assert.equal(h.read('map')[0][0],'TRIP');
    h.wait(1);
    assert.deepEqual(h.read('map'),[]);
    h.drive('P',0);
    assert.equal(h.opens,1);
    h.s.press('summary');
    assert.match(h.view.summary,/0.12 км/);
});

test('Parking after reverse works with the motor running. Leaving P revokes even over a live strip',t=>{
    const h=rig(t);
    h.s.press('fuelBar');
    h.drive('D',25);h.wait(1000);h.drive('D',12);
    h.drive('R',2);h.wait(100);
    h.drive('P',2);
    assert.equal(h.s.reportUntil,0);
    h.add('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:3000});
    h.drive('P',0);
    assert.deepEqual(h.read('map').map(x=>x[0]),['TRIP','FLOW']);
    const old=h.read;
    h.drive('D',0);
    assert.deepEqual(old('map'),[]);
    assert.deepEqual(h.read('map').map(x=>x[0]),['FLOW']);
    h.drive('P',0);
    assert.deepEqual(h.read('map').map(x=>x[0]),['FLOW']);
});

test('No parked report at startup, at Auto Stop in D, on a stale signal, or with the option off',t=>{
    const h=rig(t);
    h.drive('D',0);h.wait(1000);h.drive('D',0);h.drive('P',0);
    assert.equal(h.opens,0);
    h.s.press('parkReport');
    assert.equal(profile.normalize(h.s.p).parkReport,false);
    h.drive('D',35);h.wait(1000);h.drive('D',0);h.drive('P',0);h.wait(200);
    assert.equal(h.opens,0);
    assert.match(h.view.status,/Макс. масло/);
    h.s.press('parkReport');
    h.drive('D',35);h.wait(1000);h.drive('D',0);
    h.add('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:0});
    assert.equal(h.opens,0);
    h.drive('P',0);
    assert.equal(h.read('map')[0][0],'TRIP');
    h.wait(2500);
    assert.deepEqual(h.read('map'),[]);
    h.drive('P',0);
    assert.equal(h.opens,1);
});

test('Parked panel renders full, partial, short and long drives, clear of all four fuel positions',()=>{
    const Trip=require('../apps/yan_smart_cluster/src/trip.js');
    const strip=require('../apps/yan_smart_cluster/src/strip.js');
    const fuel=require('../apps/yan_smart_cluster/src/consumption.js');
    for(const partial of [false,true]) for(const barPosition of ['top','bottom','left','right']) {
        for(const ms of [1200,2232000,3600000,444444444,31536000000]) {
            const trip=Object.assign(new Trip(),{km:ms/100000,elapsed:ms,partial,parked:true,recorded:true});
            const item=trip.parkedCard(partial,{count:1,total:72000,netMl:partial ? -12.5 : 15});
            assert.equal(item[6].speed,partial || ms<10000 ? '--' : '36');
            assert.equal(item[6].stops,'01:12');
            const [panel,bar]=strip.layout([item,fuel.card({kmh:0},{barPosition},8.0,1)],'map');
            assert.ok(panel.y+panel.h<=bar.y || bar.y+bar.h<=panel.y);
            assert.ok(panel.y+panel.h<281 && panel.x+panel.w/2===544);
            assert.deepEqual([panel.w,panel.h],[496,141]);
            assert.ok(panel.x>=284 && panel.x+panel.w<=804);
            assert.equal(strip.draw(panel.items,panel.iw,panel.ih).length,444*126*4);
        }
    }
});

test('Two gearbox signals must agree before reporting. Brief disagreement at rest preserves a full trip',t=>{
    const h=rig(t);
    h.drive('D',36);
    for(let i=0;i<11;i++) {h.wait(1000);h.drive('D',36);}
    h.drive('D',0);
    h.add('DataPowerTrain2',{statusGearSelectionDrive:5});
    h.add('statusGearboxDrive',{statusActualStageDrive:'P'});
    h.wait(80);
    assert.equal(h.s.reportUntil,0);
    assert.equal(h.opens,0);
    h.add('DataPowerTrain2',{statusGearSelectionDrive:3});
    assert.equal(h.read('map')[0][6].speed,'36');
    h.add('DataPowerTrain2',{statusGearSelectionDrive:2});
    assert.deepEqual(h.read('map'),[]);
    assert.equal(h.s.stopLayer,null);
});
