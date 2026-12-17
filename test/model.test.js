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
        start: (read, fail, shown) => {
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

test('Cold start: strict five seconds per sensor, warm start stays empty, preview still works', t => {
    const h = rig(t);
    h.temps(40,50);
    h.s.press('auto');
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
    h.s.press('preview');
    assert.equal(h.read().length,2);
});

test('A sample gap and equality reset the pending warm-up timer', () => {
    const m = new Model(), p = profile.normalize();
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
    profile.next(p,'auto');
    profile.next(p,'oilLimit');
    p.rawSpeed = 12;
    assert.equal(store.save(p),true);
    assert.equal(store.load().oilLimit,85);
    assert.equal(store.load().auto,true);
    assert.equal(store.load().rawSpeed,undefined);
    fs.writeFileSync(path.join(dir,'x7-profile.json'),'{');
    assert.deepEqual(store.load(),profile.normalize());
});

test('Settings are locked without P, master always stops, failed map waits for fresh samples', t => {
    const h = rig(t);
    h.temps(50,60);
    h.s.press('auto');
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
