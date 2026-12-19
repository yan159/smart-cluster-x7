'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { Readings, watch } = require('../apps/yan_smart_cluster/src/signals.js');
const Session = require('../apps/yan_smart_cluster/src/session.js');
const render = require('../apps/yan_smart_cluster/src/render.js');
const strip = require('../apps/yan_smart_cluster/src/strip.js');

function parked(add) {
    add('statusGearboxDrive', { statusActualStageDrive: 1 });
    add('statusCarSpeed2', { speedVehicleCentreOfGravity: 0 });
    add('statusEngineTemperature', { temperatureEngineOilDrive: 103, temperatureEngineDrive: 118 });
}

test('Fresh, unambiguous P and zero speed are both required', () => {
    const r = new Readings();
    const add = (key, v) => r.receive(key, v, 10);
    assert.equal(r.read(10).ready, false);
    parked(add);
    assert.equal(r.read(2509).ready, true);
    assert.equal(r.read(2510).ready, false);
    for (const raw of [1, 65535, '0', null, -1, false]) {
        add('statusCarSpeed2', { speedVehicleCentreOfGravity: raw });
        assert.equal(r.read(10).ready, false);
    }
    parked(add);
    for (const raw of ['D', 'NP', 2, 4, 1, null]) {
        add('DataPowerTrain2', { statusGearSelectionDrive: raw });
        assert.equal(r.read(10).ready, false);
    }
    add('DataPowerTrain2', { statusGearSelectionDrive: 3 });
    assert.equal(r.read(10).ready, true);
    add('statusGearboxDrive', { statusActualStageDrive: 'R' });
    assert.equal(r.read(10).ready, false);
});

test('Unknown, expired and fixed gearbox values stay blank', () => {
    const r = new Readings();
    const add = (key, v) => r.receive(key, v, 0);
    parked(add);
    add('basicDataSet', { valueTemperatureTransmissionOil: 98 });
    add('basicDataSet', { valueTemperatureTransmissionOil: 98 });
    const flags = { atf: true, oil: true, coolant: true };
    assert.deepEqual(strip.rows(r.read(0), flags), [['OIL','55°C'], ['H2O','70°C']]);
    add('basicDataSet', { valueTemperatureTransmissionOil: 99 });
    assert.equal(r.read(0).atf, 51);
    add('statusEngineTemperature', { temperatureEngineOilDrive: 255, temperatureEngineDrive: null });
    assert.deepEqual(strip.rows(r.read(0), flags), [['ATF','51°C']]);
    assert.deepEqual(strip.rows(r.read(2500), flags), []);
    assert.equal(strip.draw([['OIL','-48°C'], ['ATF','206°C']]).length, 444 * 42 * 4);
});

function harness(t) {
    let now = 0, receive;
    const h = { starts: 0, drops: 0, watches: 0 };
    const s = h.session = new Session({}, view => { h.view = view; }, {
        now: () => now,
        watch: (_, cb) => { receive = cb; h.watches++; return () => { h.watches--; }; },
        start: (read, fail, shown) => {
            h.starts++;
            h.read = read;
            h.fail = fail;
            h.shown = shown;
            return () => { h.drops++; };
        }
    });
    h.advance = ms => { now += ms; s.check(); };
    h.add = (k,v) => receive(k,v,now);
    h.begin = () => { s.press('master'); parked(h.add); };
    t.after(() => s.disable());
    return h;
}

test('Default off, per-metric switches, master off and no automatic replay', t => {
    const h = harness(t), s = h.session;
    s.resume();
    assert.equal(h.starts + h.watches, 0);
    h.begin();
    s.press('coolant');
    assert.deepEqual(h.read().map(item => item.slice(0,2)), [['OIL','55°C']]);
    s.press('oil');
    assert.equal(h.drops,h.starts);
    s.press('oil');
    const before = h.starts;
    s.press('master');
    assert.equal(h.drops,before);
    assert.equal(h.watches,0);
    s.resume();
    parked(h.add);
    assert.equal(h.starts,before);
    s.press('master');
    assert.equal(h.starts,before);
    parked(h.add);
    assert.equal(h.starts,before+1);
});

for (const why of ['speed', 'selector', 'stale', 'disconnect', 'cancel']) {
    test('Automatic display stops on ' + why, t => {
        const h = harness(t);
        h.begin();
        assert.equal(h.starts, 1);
        h.shown();
        if (why === 'speed') h.add('statusCarSpeed2', { speedVehicleCentreOfGravity: 1 });
        if (why === 'selector') h.add('statusGearboxDrive', { statusActualStageDrive: 'R' });
        if (why === 'stale') h.advance(2500);
        if (why === 'disconnect') h.fail('lost');
        if (why === 'cancel') h.session.press('master');
        assert.equal(h.drops, 1);
        assert.equal(h.starts, 1);
        assert.deepEqual(h.read(), []);
    });
}

test('A single switch keeps warm temperatures visible beyond 30 seconds in P and D', t => {
    const h = harness(t);
    h.begin();
    for (let i=0; i<120; i++) {
        h.advance(1000);
        h.add('statusGearboxDrive',{statusActualStageDrive:i < 60 ? 'P' : 'D'});
        h.add('statusCarSpeed2',{speedVehicleCentreOfGravity:i < 60 ? 0 : 640});
        h.add('statusEngineTemperature',{temperatureEngineDrive:145,temperatureEngineOilDrive:140});
        assert.equal(h.read().length,2);
    }
    assert.equal(h.starts,1);
    assert.equal(h.drops,0);
    h.session.press('master');
    assert.equal(h.watches,0);
    assert.equal(h.drops,1);
});

test('ID7 only subscribes to the three fields without getters, even with generic SDK wrappers', async t => {
    const fields = ['statusGearboxDrive', 'DataPowerTrain2', 'basicDataSet'];
    const expected = {
        'de.bmw.infrastructure.VehicleInformation': { statusGearboxDrive: 's', DataPowerTrain2: 's' },
        'de.bmw.infrastructure.analytics.BasicDataSet': { basicDataSet: 's' },
        'de.bmw.infotainment.vehicle.Vehicle2': { statusCarSpeed2: 'rs' },
        'de.bmw.infotainment.KombiIF': { statusBordcomputerAverage:'rs', statusRangeTankStatus:'rs' },
        'de.bmw.infotainment.vehicle.CDS': { statusEngineTemperature: 'rs', statusEngineSpeed2: 'rs' },
        'de.bmw.infotainment.drivingexcitement.FES': { statusActualValueTorque2:'rs',
            statusSwitchDriveDynamicSport2:'rs', statusFESVehicleDynamicSwitchHMI:'rs' }
    };
    const manifest = require('../apps/yan_smart_cluster/package/manifest.json');
    for (const [iface, attrs] of Object.entries(expected)) {
        assert.deepEqual(manifest.proxies[iface].attributes, attrs);
    }
    const events = {}, getters = [], r = new Readings();
    const close = watch({
        async buildTypedProxy(iface) {
            const p = { init() {}, waitUntilAvailable() {}, shutdown() {} };
            for (const key of Object.keys(expected[iface])) {
                p[key] = {
                    subscribe(cb) { events[key] = cb; },
                    getValue() { getters.push(key); return new Promise(() => {}); }
                };
            }
            return p;
        }
    }, (key, data) => r.receive(key, data, 0));
    t.after(close);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(getters.sort(), Object.values(expected).flatMap(o => Object.keys(o)).filter(k => !fields.includes(k)).sort());
    for (const field of fields) assert.equal(typeof events[field], 'function');
    events.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 });
    assert.equal(r.read(0).ready, false);
    events.DataPowerTrain2({ statusGearSelectionDrive: 3 });
    assert.equal(r.read(0).ready, true);
    events.statusGearboxDrive({ statusActualStageDrive: 'D' });
    assert.equal(r.read(0).ready, false);
    events.basicDataSet({ valueTemperatureTransmissionOil: 80 });
    events.basicDataSet({ valueTemperatureTransmissionOil: 81 });
    assert.equal(r.read(0).atf, 33);
    close();
    events.statusGearboxDrive({ statusActualStageDrive: 'P' });
    assert.equal(r.read(0).ready, false);
});

test('A late getter cannot overwrite a speed notification', async t => {
    let notify, answer;
    const samples = [];
    const close = watch({
        buildTypedProxy: async () => ({
            init() {}, waitUntilAvailable() {}, shutdown() {},
            statusCarSpeed2: {
                subscribe(cb) { notify = cb; },
                getValue() { return new Promise(r => { answer = r; }); }
            }
        })
    }, (field,v) => samples.push(v));
    t.after(close);
    await new Promise(r => setImmediate(r));
    notify(64);
    answer(0);
    await new Promise(r => setImmediate(r));
    close();
    notify(0);
    assert.deepEqual(samples, [64]);
});

const map = 'target map: slot 0x100 scene 0x10004f0 1088x480: shown (ours)\n';
const video = 'layer 7 video of waze-on-cluster on map, content z 0, guide_hold 0: shown\n';
const turn = 'layer 9 image of waze-on-cluster on map, content z 1: shown\n';
test('Requires one map feed and yields to other layers', () => {
    assert.equal(render.inspect(map + video), '');
    for (const bad of [map, video, map + video + turn, map + video + video,
        map.replace('shown','hidden') + video, map + video.replace('shown','stalled')]) {
        assert.ok(render.inspect(bad));
    }
});

function packet(data) {
    const body = Buffer.from('J' + JSON.stringify(data));
    const hdr = Buffer.alloc(4);
    hdr.writeUInt32LE(body.length);
    return Buffer.concat([hdr, body]);
}

const idle = map.replace('shown (ours)','idle') + 'slot 0x100 status 1: 0x0 class 0 map 0\n';
const center = map + 'slot 0x100 status 2: 0x10004f0 class 0 map 1\n' +
    'layer 8 image of yan_smart_cluster on map, ambient z 0, guide_hold 0: shown\n';

const bmw = idle.replace('status 1: 0x0 class 0 map 0','status 2: 0x1000300 class 0 map 1');

test('The native BMW map always wins, even after disconnect or during a video race', () => {
    for (const seen of [true,false]) {
        for (const text of [bmw, bmw.replace('0x1000300','0x01000300'),
            bmw.replace('map 1','map 2'), bmw.replace('idle','shown (us)')+video,
            bmw.replace('0x1000300','0x10004f0 class 0 map 0, 0x1000300')]) {
            const result = render.scene(text,false,seen,true);
            assert.equal(result.reason,'Центр занят картой BMW');
            assert.equal(result.mode,undefined);
        }
    }
    const queued = center.replace('map 1','map 1, 0x1000300 class 0 map 3');
    assert.equal(render.scene(queued,true,true,true).reason,'Центр занят картой BMW');
    assert.equal(render.scene(queued+video,true,true,true).mode,'map');
    assert.equal(render.scene(idle,false,true,true).mode,'center');
    assert.equal(render.scene(idle,false,true,false).mode,undefined);
    assert.equal(render.scene(center,true,true,true).mode,'center');
    assert.equal(render.scene(center,true,true,false).mode,undefined);
    assert.equal(render.scene(map+video+'slot 0x100 status 2: 0x10004f0 class 0 map 1, 0x1000300 class 0 map 3',
        false,true,true).mode,'map');
});

test('Only an explicitly free ID7 slot permits the center. No moving fallback after Waze', () => {
    assert.equal(render.scene(idle,false,false).mode,'center');
    assert.equal(render.scene(center,true,false).mode,'center');
    assert.equal(render.scene(center.replace('shown (ours)','acquiring').replace(': shown',': waiting - load'),true,false).mode,'center');
    assert.equal(render.scene(center+video,true,false).mode,'map');
    assert.equal(render.scene(center+video+turn,true,false).seen,true);
    assert.ok(render.scene(idle,false,true).reason);
    for (const busy of [idle.split('\n')[0],center, idle.replace('status 1','status 0'),
        idle.replace('status 1','status 2'),idle.replace('map 0','map 1'),idle + turn,
        idle + video.replace('shown','stalled'), idle.replace('idle','idle (stock)'),
        idle.replace('idle','idle refused: busy'), idle + 'slot 0x105 status 2: 0x1 class 0 map 1',
        idle + 'slot 0x111 status 2: 0xaa class 0 map 1']) {
        assert.ok(render.scene(busy,false,false).reason, busy);
    }
});

test('Large cards center as a group with one to three live sensors', () => {
    for (const n of [1,2,3]) {
        const rows = ['OIL','H2O','ATF'].slice(0,n).map(k => [k,'-48°C',0,'warm',false,'left']);
        const [b] = strip.layout(rows,'center');
        assert.deepEqual([b.x+b.w/2,b.y+b.h/2],[544,240]);
        const frame = strip.draw(rows,b.w,b.h);
        assert.equal(frame.length,n*200*120*4);
        assert.ok(frame.some(v => v>0));
    }
});

for (const mode of ['replace','bmw','parkedReturn','handoff','ok', 'corners', 'id8', 'wrong size', 'bad length']) {
    test('Unix socket, fragmented renderer events: ' + mode, { timeout: 4000 }, async t => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(),'x7-'));
        const file = path.join(dir,'r.sock');
        const server = net.createServer();
        server.listen(file);
        await once(server, 'listening');
        let result, confirmed = false, latched = 0;
        const modes = [];
        const ended = new Promise(r => { result = r; });
        const rows = mode === 'replace' ? ['OIL','H2O'].map(k => [k,'55°C',0.6,'warm',false,'corners']) :
            mode === 'corners' ? ['OIL','H2O','ATF'].map(k => [k,'55°C',0.6,'warm',false,'corners']) :
            [['OIL','55°C']];
        const close = render.start(() => rows, result, view => { confirmed = true; modes.push(view); }, file,
            {seen:mode === 'bmw' || mode === 'parkedReturn',parked:() => true,replace:() => mode === 'replace',onMap:() => latched++});
        const [socket] = await once(server,'connection');
        t.after(() => {
            close();
            socket.destroy();
            server.close();
            fs.rmSync(dir,{recursive:true,force:true});
        });
        const seen = [];
        let buf = Buffer.alloc(0);
        socket.on('data', b => {
            buf = Buffer.concat([buf,b]);
            while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
                const len = buf.readUInt32LE(0);
                const data = buf.slice(5,4+len);
                const msg = buf[4] === 74 ? JSON.parse(data) : { op:'frame', data };
                seen.push(msg);
                buf = buf.slice(4+len);
                if (msg.op === 'hello') {
                    const hello = packet({ev:'hello',proto:1,backend:mode === 'id8' ? 'id8' : 'id7',
                        targets:mode === 'wrong size' ? 'map:874x749' : 'map:1088x480,panel:1920x720'});
                    if (mode === 'bad length') socket.write(Buffer.alloc(4,255));
                    else {
                        socket.write(hello.slice(0,2));
                        setImmediate(() => {
                            socket.write(hello.slice(2));
                            if (mode === 'handoff') socket.write(packet({ev:'target',target:'map',state:'idle',holder:'none'}));
                        });
                    }
                }
                if (msg.op === 'status') {
                    const active = center.replace('map 1','map 1, 0x1000300 class 0 map 3');
                    const text = mode === 'replace' ? [bmw,active+video,map+video+turn][modes.length] :
                        mode === 'bmw' ? bmw :
                        mode === 'parkedReturn' ? [idle,center+video,bmw][modes.length] :
                        mode === 'handoff' ? [idle,center+video,idle][modes.length] :
                        map + video + (confirmed ? turn : '');
                    socket.write(packet({ev:'status',text}));
                }
                if (mode === 'replace' && msg.op === 'frame' && !confirmed) {
                    socket.write(packet({ev:'target',target:'map',state:'parked',holder:'stock'}));
                    socket.write(packet({ev:'target',target:'map',state:'shown',holder:'us'}));
                }
                if (msg.op === 'frame') socket.write(Buffer.concat(['stalled','shown'].map(state => packet({ev:'layer',ref:msg.data.readUInt32LE(0),state}))));
            }
        });
        const reason = await ended;
        if (mode === 'replace') {
            assert.match(reason,/занята/);
            assert.deepEqual(modes,['replacement','map']);
            assert.equal(latched,1);
            const layers = seen.filter(m => m.op === 'layer');
            assert.deepEqual(layers.map(l => [l.class,l.contend,l.x,l.y,l.w,l.h]),[
                ['ambient',1,344,180,400,120],['overlay',0,322,24,148,42],['overlay',0,618,24,148,42]
            ]);
            assert.equal(layers[0].guide_hold,0);
            assert.ok(layers.every(l => l.target === 'map' && !l.exclusive && l.yield));
            const drop = seen.find(m => m.op === 'drop');
            assert.equal(drop.ref,layers[0].ref);
            assert.ok(seen.indexOf(drop)<seen.indexOf(layers[1]));
            return;
        }
        if (mode === 'bmw') {
            assert.equal(reason,'Центр занят картой BMW');
            assert.deepEqual(seen.map(m => m.op),['hello','status']);
            return;
        }
        if (mode === 'handoff' || mode === 'parkedReturn') {
            assert.deepEqual(modes,['center','map']);
            assert.equal(latched,1);
            assert.match(reason,mode === 'handoff' ? /Maps on Cluster/ : /картой BMW/);
            assert.deepEqual(seen.map(m => m.op),['hello','status','layer','frame','status','drop','layer','frame','status']);
            const layers = seen.filter(m => m.op === 'layer');
            assert.deepEqual(layers.map(l => [l.class,l.guide_hold,l.x,l.y,l.w,l.h]),
                [['ambient',0,444,180,200,120],['overlay',1,322,24,444,42]]);
            assert.ok(layers.every(l => !l.contend && !l.exclusive && l.yield && l.target === 'map'));
            assert.equal(seen[3].data.length,14+200*120*4);
            assert.equal(seen[5].ref,layers[0].ref);
            return;
        }
        if (mode === 'corners') {
            assert.equal(confirmed,true);
            assert.match(reason,/занята/);
            const layers = seen.filter(m => m.op==='layer');
            assert.deepEqual(layers.map(l => [l.ref,l.x,l.y]), [[1,322,24],[2,618,24],[3,618,338]]);
            assert.ok(layers.every(l => l.target==='map' && l.yield && !l.exclusive && !l.contend));
            assert.deepEqual(seen.filter(m => m.op==='frame').map(f => f.data.length),Array(3).fill(14+148*42*4));
            return;
        }
        if (mode !== 'ok') {
            assert.deepEqual(seen.map(m => m.op), ['hello']);
            assert.match(reason, /ID7|размер/);
            return;
        }
        assert.match(reason, /занята/);
        assert.equal(confirmed,true);
        assert.deepEqual(seen.map(m => m.op), ['hello','status','layer','frame','status']);
        const layer = seen[2], frame = seen[3].data;
        assert.equal(layer.target,'map');
        assert.equal(layer.exclusive + layer.contend,0);
        assert.equal(layer.yield,1);
        assert.ok(layer.x >= 0 && layer.y >= 0 && layer.x+layer.w <= 1088 && layer.y+layer.h <= 480);
        assert.equal(frame.readUInt32LE(0),1);
        assert.equal(frame.readUInt16LE(12),0);
        assert.deepEqual(frame.slice(14),strip.draw([['OIL','55°C']]));
    });
}

test('Cold boot recovers delayed providers and notifications, OFF cancels retries', async t => {
    let connections = 0, attempts = 0, pending = 0;
    const events = [];
    let resolve;
    const received = new Promise(r => { resolve = r; });
    const stop = watch({
        async buildTypedProxy(iface) {
            const selector = iface.endsWith('.VehicleInformation');
            if (selector && !connections++) throw new Error('provider starting');
            const p = {init() {}, waitUntilAvailable() {}, shutdown() {}};
            if (selector) {
                p.statusGearboxDrive = { async subscribe(cb) {
                    if (!attempts++) throw new Error('not ready yet');
                    cb({statusActualStageDrive:'P'});
                }};
                p.DataPowerTrain2 = { async subscribe() { pending++; throw new Error('offline'); }};
            }
            return p;
        }
    }, (field,value) => {events.push([field,value]);resolve();},5);
    t.after(stop);
    await received;
    stop();
    const n = pending;
    await new Promise(r => setTimeout(r,35));
    assert.equal(pending,n);
    assert.equal(connections,2);
    assert.deepEqual(events,[['statusGearboxDrive',{statusActualStageDrive:'P'}]]);
});

test('Replacement requires an explicit warm-up request, P and only the ID7 BMW map', () => {
    const check = text => render.scene(text,false,false,true,true,false);
    assert.equal(check(bmw).mode,'replacement');
    assert.equal(check(bmw.replace('0x1000300','0x01000300')).mode,'replacement');
    assert.equal(render.scene(bmw,false,false,false,true,false).mode,undefined);
    assert.equal(render.scene(bmw,false,false,true,false,false).mode,undefined);
    for (const text of [bmw.replace('class 0','class 1'),bmw.replace('map 1','map 2'),
        bmw.replace('map 1','map 3'),bmw.replace('0x1000300','0x1000301'),
        bmw.replace('idle','parked (foreign)'),bmw.replace('0x10004f0','0x1000410'),
        bmw.replace('map 1','map 1, 0xabcd class 0 map 3'),bmw+turn,bmw+video,
        bmw+'slot 0x111 status 2: 0x1000360 class 0 map 1',
        bmw+'slot 0x103 status 2: 0x1000310 class 0 map 1',
        bmw+'slot 0x105 status 2: 0x1000314 class 0 map 1',
        bmw+'slot 0x323 status 2: 0x1000210 class 0 map 1']) {
        assert.equal(check(text).mode,undefined,text);
    }
    const replacing = center.replace('map 1','map 1, 0x1000300 class 0 map 3');
    const active = text => render.scene(text,true,false,true,true,true);
    const pending = video.replace(': shown',': stalled');
    assert.equal(active(replacing).mode,'replacement');
    assert.equal(active(replacing+pending).mode,'replacement');
    assert.equal(active(replacing+pending+pending).mode,undefined);
    assert.equal(active(replacing+video).mode,'map');
    assert.equal(active(replacing+turn).mode,undefined);
    assert.equal(render.scene(replacing,true,false,false,false,true).mode,undefined);
});

test('Active BMW warnings and directions take priority even during Waze video', () => {
    for (const slot of ['103','105']) {
        const prefix = 'slot 0x'+slot+' status 2: ';
        const hold = '0x10004f1 class 0 map 1';
        const behind = '0x1000310 class 0 map 3';
        assert.equal(render.inspect(map+video+prefix+hold+', '+behind),'');
        assert.equal(render.inspect(map+video+prefix+behind),'');
        assert.ok(render.scene(idle+prefix+hold,false,false,true).reason);
        for (const id of ['0x1000310','0x1000314','0x1234567']) {
            for (const state of [1,2]) {
                const entry = id+' class 0 map '+state;
                for (const scene of [entry,hold+', '+entry,entry+', '+hold]) {
                    const result = render.scene(map+video+prefix+scene,false,false,true,true);
                    assert.equal(result.mode, undefined);
                    assert.equal(result.reason, 'Подсказка BMW');
                    assert.equal(result.seen,true);
                }
            }
        }
    }
    assert.equal(render.inspect(map+video+'slot 0x111 status 2: 0x1000210 class 0 map 1'),'Сообщение BMW');
    assert.ok(render.inspect(map+video+turn));
    assert.equal(render.inspect(map+video+turn.replace('shown','hidden')),'');
});

test('Comfort style switch with delayed image upload, then all sizes without losing the fuel layer', {timeout:7000}, async t => {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'x7-style-'));
    const file=path.join(dir,'render.sock');
    const server=net.createServer();
    server.listen(file);
    await once(server,'listening');
    const sizes=[148,148,148,172,124,148,148];
    let tick=-1, end, confirmations=0;
    const result=new Promise(resolve=>{ end=resolve; });
    const close=render.start(()=>{
        const theme=tick===0 || tick===6 ? 'M Sport' : 'M Performance';
        const rows=[['OIL','53°C',53/80],['H2O','56°C',56/85]].map(r=>
            r.concat(['warm',false,'top',null,{theme,size:sizes[tick],opacity:100,slot:0}]));
        const fuel=require('../apps/yan_smart_cluster/src/consumption.js');
        const p=require('../apps/yan_smart_cluster/src/profile.js').normalize({barStyle:'wings'});
        return rows.concat([fuel.card({kmh:0},p,9.9,1)]);
    },end,()=>{ confirmations++; },file);
    const [socket]=await once(server,'connection');
    t.after(()=>{ close(); socket.destroy(); server.close(); fs.rmSync(dir,{recursive:true,force:true}); });
    const messages=[], frames=[];
    let buf=Buffer.alloc(0), arc;
    const shown=ref=>socket.write(packet({ev:'layer',ref,state:'shown'}));
    socket.on('data',chunk=>{
        buf=Buffer.concat([buf,chunk]);
        while (buf.length>=4 && buf.length>=4+buf.readUInt32LE(0)) {
            const size=buf.readUInt32LE(0);
            const body=buf.slice(5,size+4), type=buf[4];
            buf=buf.slice(size+4);
            if (type===70) {
                const ref=body.readUInt32LE(0);
                frames.push([tick,ref,body.length]);
                if (tick===1) {
                    arc=ref;
                    socket.write(packet({ev:'layer',ref,state:'waiting',reason:'target shown'}));
                } else shown(ref);
                continue;
            }
            const msg=JSON.parse(body);
            messages.push(msg);
            if (msg.op==='hello') socket.write(packet({ev:'hello',proto:1,backend:'id7',targets:'map:1088x480'}));
            if (msg.op==='status') {
                tick++;
                const extra=tick===2 ? 'layer 19 image of yan_smart_cluster on map, overlay z 0: waiting - target shown\n' :
                    tick===7 ? turn : '';
                socket.write(packet({ev:'status',text:map+video+extra}));
                if (tick===2) shown(arc);
            }
        }
    });
    const why=await result;
    assert.equal(tick,7,why);
    assert.match(why,/занята/);
    const layers=messages.filter(m=>m.op==='layer');
    assert.equal(layers.length,4);
    assert.equal(layers[2].ref,arc);
    assert.deepEqual(messages.filter(m=>m.op==='set').map(m=>[m.ref,m.w,m.h]),
        [[arc,243,316],[arc,201,261],[arc,234,304]]);
    assert.deepEqual(messages.filter(m=>m.op==='drop').map(m=>m.ref),[layers[0].ref,arc]);
    assert.equal(frames.filter(f=>f[1]===layers[1].ref).length,1);
    assert.equal(frames.filter(f=>f[1]===arc).length,1);
    assert.ok(confirmations>=3);
});

test('Pending image grace is limited to our uploads and cannot mask BMW or Waze',()=>{
    const check=(lines,count)=>render.scene(map+video+lines,false,true,true,false,false,count);
    const own='layer 19 image of yan_smart_cluster on map, overlay z 0: waiting - target shown\n';
    assert.equal(check(own,1).mode,'map');
    assert.equal(check(own.replace('waiting - target shown','stalled'),1).mode,'map');
    assert.ok(check(own,0).reason);
    assert.ok(check(own+own,1).reason);
    assert.ok(check(own.replace('yan_smart_cluster','other'),1).reason);
    assert.ok(check(own+turn,1).reason);
    assert.ok(check(own+'slot 0x111 status 2: 0x1000300 class 0 map 1\n',1).reason);
    assert.ok(check(own+'slot 0x100 status 2: 0x1000300 class 0 map 1\n',1).reason);
});
