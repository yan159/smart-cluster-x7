'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const src='../apps/yan_smart_cluster/src/';
const {AutoStop,card}=require(src+'autostop.js');
const {Readings,watchMsa}=require(src+'signals.js');
const profile=require(src+'profile.js');
const Session=require(src+'session.js');
const strip=require(src+'strip.js');

function data(now,kmh=0,rpm=0,extra={}) {
    return Object.assign({now,gear:'D',kmh,rpm,msa:true,coolant:88,
        time:{gear:now,kmh:now,rpm:now,msa:now}},extra);
}
function drive() {
    const a=new AutoStop();
    a.update(data(0,30,1500),0);
    a.update(data(500,0,710),0);
    return a;
}
const p=profile.normalize({stopTimer:true});

test('Start/Stop is opt-in. MSA on does not mean the engine stopped',()=>{
    assert.equal(profile.normalize({enabled:true,fuelBar:true}).stopTimer,false);
    const r=new Readings();
    for (const [raw,value] of [[0,false],[1,true],['MSA_AKTIVIERT',true],['MSA_DEAKTIVIERT',false],[3,null],[true,null]]) {
        r.receive('statusPushButtonMSA2',{statusFunctionMSA:raw},10);
        assert.equal(r.read(10).msa,value);
    }
    r.receive('statusPushButtonMSA2',{statusFunctionMSA:1},20);
    assert.equal(r.read(2520).msa,null);
    r.receive('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:1},100);
    assert.ok(r.read(100).rpm>0);
    const a=new AutoStop();
    for(let i=0;i<7;i++) {
        const d=data(i*500,0,i<3?730:0);
        a.update(d,0);
        assert.equal(a.item(d,p),null);
    }
});

test('1 second restart at rest counts once, no bounce, next D trip resets',()=>{
    const a=drive();
    a.update(data(1000),0);
    assert.equal(a.item(data(1100),p),null);
    assert.equal(a.item(data(1500),p)[6].phase,0);
    a.update(data(2000,0,90),0);
    assert.equal(a.count,1);
    assert.equal(a.short,1);
    assert.equal(a.total,1000);
    a.update(data(2200),0);
    assert.equal(a.item(data(2600),p),null);
    a.update(data(3000,0,700,{gear:'P'}),0);
    assert.equal(a.count,1);
    a.update(data(3500,10,1400),3500);
    assert.equal(a.count,0);
});

test('Exact phase boundaries, countdown, no ml without stable idle readings',()=>{
    const a=drive();
    for(let i=0;i<=12;i++) {
        const d=data(1000+i*1000);
        a.update(d,0);
        if (!i) continue;
        const m=a.item(d,p)[6];
        assert.equal(m.phase,i<3 ? 0 : i<10 ? 1 : 2);
        assert.equal(m.delta,Math.abs(10-i));
        assert.equal(m.ml,null);
    }
    a.update(data(13500,0,80),0);
    assert.equal(a.complete,false);
    assert.match(a.balance(),/нет замеров/);
});

test('Reject stale inputs, missing values, MSA changes, non-drive and time jumps',()=>{
    for(const bad of [{msa:null},{msa:false},{kmh:null},{rpm:null},{gear:'N'},{gear:'P'},{gear:'R'},{gear:'?'},
        ...['rpm','msa','kmh','gear'].map(k=>({time:{...data(3000).time,[k]:500}}))]) {
        const a=drive();
        a.update(data(1000),0);
        const d=data(3000,0,0,bad);
        assert.equal(a.item(d,p),null);
        a.update(d,0);
        a.update(data(3200,0,700),0);
        assert.equal(a.count,0);
    }
    for(const time of [500,3500]) {
        const a=drive();
        a.update(data(1000),0);
        a.update(data(time,0,700),0);
        assert.equal(a.count,0);
    }
});

test('Speed before RPM hides the timer and excludes moving time',()=>{
    const a=drive();
    a.update(data(1000),0);
    a.update(data(2000,1),0);
    assert.equal(a.item(data(2000,1),p),null);
    a.update(data(2200,2,600),0);
    assert.equal(a.total,1000);
    a.update(data(2400),0);
    a.update(data(3000,1),0);
    a.update(data(4400,3,700),0);
    assert.equal(a.count,1);
});

test('Use distinct, warm, stable idle readings, signed range and no samples across trips',()=>{
    const a=drive();
    for(let i=1;i<=5;i++) {
        const at=i*1000;
        a.update(data(at,0,710),0,{lph:[1,1,0.9,0.92,0.88][i-1],at});
    }
    assert.equal(a.samples.length,3);
    a.update(data(5100,0,710),0,{lph:2.4,at:5000});
    assert.equal(a.samples.length,3);
    assert.equal(a.estimate(data(5200)),0.9);
    assert.equal(a.estimate(data(5200,0,0,{coolant:70})),null);
    assert.equal(a.estimate(data(306000)),null);
    for(let i=6;i<=20;i++) a.update(data(i*1000),0);
    assert.equal(a.item(data(20000),p)[6].ml,1);
    a.update(data(20000,0,900),0);
    assert.equal(a.low,1);
    assert.equal(a.high,2.75);
    a.update(data(21000,5,700),0);
    a.update(data(22000),0);
    a.update(data(23000,0,100),0);
    assert.equal(a.low,-1.25);
    assert.equal(a.high,2.25);
    assert.match(a.balance(),/-1.3 .*\+2.3/);
    a.update(data(24000,1,700),24000);
    assert.equal(a.samples.length,0);
});

test('Cold, moving, stale, outlying or inconsistent samples cannot generate ml',()=>{
    const a=drive();
    for(let i=1;i<=11;i++) {
        const at=i*1000;
        const d=data(at,i===3 ? 4 : 0,710,{coolant:i<3 ? 45 : 90});
        a.update(d,0,{at:i===8 ? at-3000 : at,lph:i===7 ? 7 : i===9 ? 2.3 : i===10 ? .4 : 1});
    }
    assert.equal(a.estimate(data(11000)),null);
});

test('All layouts fit in the existing fuel strip in day and night modes',()=>{
    for(const barPosition of ['top','bottom','left','right']) for(const night of [false,true]) {
        for (const sec of [1,3,10,11,44,88,144,444,999]) for (const rate of [null,0.9,2.5]) {
            const item=card(sec*1000,rate,{night:true,barPosition},night);
            const b=strip.layout([item],'map')[0];
            assert.equal(strip.draw(b.items,b.w,b.h).length,b.w*b.h*4);
        }
    }
});

test('MSA observer reads only CDS2 on demand and releases the proxy',async()=>{
    const tick=()=>new Promise(resolve=>setImmediate(resolve));
    let receive,closed=0,unsub=0;
    const values=[];
    const stop=watchMsa({async buildTypedProxy(name,id){
        assert.equal(name,'de.bmw.infotainment.vehicle.CDS2');
        assert.equal(id,'1');
        return {init(){},waitUntilAvailable(){},shutdown(){closed++;},statusPushButtonMSA2:{
            subscribe(cb){receive=cb;return 9;},unsubscribe(id){unsub=id;},getValue(){return {statusFunctionMSA:1};}
        }};
    }},(key,v)=>values.push(v.statusFunctionMSA));
    await tick();await tick();
    stop();receive({statusFunctionMSA:0});await tick();
    assert.deepEqual(values,[1]);
    assert.equal(closed,1);assert.equal(unsub,9);
});

test('Independent timer, Waze only, no engine diagnostics, parking and late callbacks',async t=>{
    let now=0,send,msa,view,draw,opens=0,reads=0;
    const s=new Session({buildTypedProxy(){reads++;}},v=>{view=v;},{
        now:()=>now,
        watch:(_,cb)=>{send=(key,v)=>cb(key,v,now);return ()=>{};},
        watchMsa:(_,cb)=>{msa=cb;opens++;return ()=>opens--;},
        start:cb=>{draw=cb;return ()=>{};}
    });
    t.after(()=>s.disable());
    const report=(gear,kmh,rpm)=>{
        send('statusGearboxDrive',{statusActualStageDrive:gear});
        send('statusCarSpeed2',{speedVehicleCentreOfGravity:kmh*64});
        send('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:rpm*4});
        s.check();
    };
    s.enable();
    report('P',0,750);
    assert.equal(opens,0);
    s.press('stopTimer');
    assert.match(view.stopInfo,/нет сигнала/);
    assert.equal(opens,1);
    msa('statusPushButtonMSA2',{statusFunctionMSA:1},now);
    now=100;report('D',15,1200);
    s.press('stopTimer');
    assert.equal(s.p.stopTimer,true);
    now=500;report('D',0,0);
    now=900;s.check();
    assert.equal(draw('map')[0][6].stop,true);
    assert.deepEqual(draw('center'),[]);
    assert.deepEqual(draw('replacement'),[]);
    now=1500;report('D',0,100);
    assert.deepEqual(draw('map'),[]);
    now=1800;report('P',0,750);
    assert.match(view.stopStats,/Автостопы +1 +1 с/);
    s.press('stopTimer');
    assert.equal(opens,0);
    msa('statusPushButtonMSA2',{statusFunctionMSA:1},now);
    assert.equal(s.values.read(now).msa,null);
    s.press('stopTimer');s.press('reset');
    assert.equal(opens,0);
    s.press('stopTimer');s.press('master');
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(opens,0);
    assert.equal(reads,0);
});

test('Fuel bar replaces timer on restart at zero speed without affecting adjacent cards',t=>{
    let now=0,send,draw;
    const s=new Session({},()=>{},{
        now:()=>now,
        watch:(_,cb)=>{send=(key,v)=>cb(key,v,now);return ()=>{};},
        watchMsa:(_,cb)=>{cb('statusPushButtonMSA2',{statusFunctionMSA:1},now);return ()=>{};},
        start:(cb,fail,shown)=>{draw=cb;shown('map');return ()=>{};}
    });
    t.after(()=>s.disable());
    s.enable();
    send('statusGearboxDrive',{statusActualStageDrive:'P'});
    send('statusCarSpeed2',{speedVehicleCentreOfGravity:0});
    s.press('fuelBar');s.press('stopTimer');
    send('statusEngineTemperature',{temperatureEngineOilDrive:100});
    send('statusGearboxDrive',{statusActualStageDrive:'D'});
    send('statusCarSpeed2',{speedVehicleCentreOfGravity:1280});
    send('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:4000});
    now=500;
    send('statusCarSpeed2',{speedVehicleCentreOfGravity:0});
    send('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:0});
    now=1000;s.check();
    assert.deepEqual(draw('map').map(i=>i[0]),['OIL','FLOW']);
    assert.equal(draw('map')[1][6].stop,true);
    assert.equal(s.meter.link,null);
    now=1500;send('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:2800});
    assert.deepEqual(draw('map').map(i=>i[0]),['OIL','FLOW']);
    assert.equal(draw('map')[1][6].stop,undefined);
});
