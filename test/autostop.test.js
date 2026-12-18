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

test('Without a reliable idle use 1 L/h and the same editable restart cost',()=>{
    const a=drive();
    for(let i=0;i<=12;i++) {
        const d=data(1000+i*1000);
        a.update(d,0);
        if (!i) continue;
        const m=a.item(d,p)[6];
        assert.equal(m.fallback,true);
        assert.equal(m.phase,i<1.8 ? 0 : i<3.6 ? 1 : 2);
        assert.equal(m.delta,Math.max(0,36-i*10)/10);
        assert.equal(m.ml,i<4 ? null : Math.round((i/3.6-1)*10)/10);
    }
    a.update(data(13500,0,80),0);
    assert.equal(a.fallbackCount,1);
    assert.match(a.balance(),/\+2,5 мл +По резерву +1 из 1/);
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

test('Use current warm idle, include restart debits and start a fresh estimate at each light',()=>{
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
    assert.equal(a.item(data(20000),p)[6].ml,2.5);
    assert.equal(a.item(data(20000),p)[6].fallback,false);
    a.update(data(20000,0,900),0);
    assert.equal(a.netMl,2.5);
    a.update(data(21000,5,700),0);
    a.update(data(22000),0);
    a.update(data(23000,0,100),0);
    assert.ok(Math.abs(a.netMl-(2.5+1/3.6-1))<1e-9);
    assert.equal(a.short,1);
    assert.equal(a.fallbackCount,1);
    assert.match(a.balance(),/\+1,8 мл +По резерву +1 из 2/);
    a.update(data(24000,1,700),24000);
    assert.equal(a.samples.length,0);
    assert.equal(a.netMl,0);
    assert.equal(a.fallbackCount,0);
});

test('Cold, moving, stale, outlying or inconsistent samples cannot set the idle rate',()=>{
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
    s.press('restartMl');
    assert.equal(s.p.restartMl,1.1);
    msa('statusPushButtonMSA2',{statusFunctionMSA:1},now);
    s.press('barStyle');
    assert.equal(s.p.barStyle,'performance');
    now=100;report('D',15,1200);
    s.press('barStyle');
    assert.equal(s.p.barStyle,'performance');
    s.press('restartMl');
    assert.equal(s.p.restartMl,1.1);
    s.press('stopTimer');
    assert.equal(s.p.stopTimer,true);
    now=500;report('D',0,0);
    now=900;s.check();
    assert.equal(draw('map')[0][6].stop,true);
    assert.equal(draw('map')[0][6].barStyle,'performance');
    assert.equal(draw('map')[0][6].fallback,true);
    assert.equal(draw('map')[0][6].delta,3.6);
    assert.deepEqual(draw('center'),[]);
    assert.deepEqual(draw('replacement'),[]);
    now=1500;report('D',0,100);
    assert.deepEqual(draw('map'),[]);
    now=1800;report('P',0,750);
    assert.match(view.stopStats,/Автостопы +1 +1 с/);
    assert.match(view.stopBalance,/-0,8 мл +По резерву +1 из 1/);
    assert.match(view.stopInfo,/резерв 1,0 л/);
    assert.equal(draw('map')[0][6].stopNetMl,s.timer.netMl);
    s.logs=[{km:2,elapsed:100000,peaks:{},stopNetMl:1.25},{km:1,elapsed:60000,peaks:{}}];
    s.press('archive');
    assert.equal(view.stopBalance,'Start/Stop    +1,3 мл');
    s.press('archive');
    assert.match(view.stopBalance,/нет данных/);
    s.press('summary');
    assert.match(view.stopBalance,/-0,8 мл/);
    s.press('stopTimer');
    assert.equal(opens,0);
    msa('statusPushButtonMSA2',{statusFunctionMSA:1},now);
    assert.equal(s.values.read(now).msa,null);
    s.press('stopTimer');s.press('reset');
    assert.equal(s.p.restartMl,1);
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

test('Break-even follows the pre-stop idle rate and editable cost to the millisecond',()=>{
    for (const [rate,restartMl,ms] of [[.8,1,4500],[1,1,3600],[1.2,1,3000],[1.4,1,2572],
        [null,.5,1800],[null,2,7200],[.8,1.5,6750],[.3,2,24000],[2.5,.5,720]]) {
        const display=t=>card(t,rate,{restartMl,barPosition:'top'},false)[6];
        assert.equal(display(250).phase,0);
        assert.equal(display(ms-1).phase,1);
        assert.equal(display(ms-1).delta,.1);
        assert.equal(display(ms-1).ml,null);
        assert.equal(display(ms).phase,2);
        assert.equal(display(ms).ml,0);
        assert.equal(display(ms).fallback,rate===null);
        assert.equal(display(ms+3600).ml,rate || 1);
    }
});

test('An active stop locks both values and a new stop adapts to a changed idle load',()=>{
    const a=drive();
    a.update(data(1500,0,720),0);
    for(const [at,lph] of [[3000,.8],[4000,.79],[5000,.81]]) {
        a.update(data(at,0,720),0,{at,lph},1.5);
    }
    a.update(data(6000),0,null,1.5);
    for (let at=7000;at<=12000;at+=1000) a.update(data(at),0,null,.5);
    const first=a.item(data(12000),{...p,restartMl:.5})[6];
    assert.equal(first.fallback,false);
    assert.equal(first.delta,.8);
    a.update(data(12750,0,90),0,null,.5);
    assert.equal(a.short,0);
    assert.equal(a.netMl,0);
    a.update(data(13000,15,1200),0);
    for(let at=14000;at<19000;at+=1000) a.update(data(at,0,700),0,{at,lph:1.4});
    a.update(data(19000),0,null,1);
    a.update(data(21000),0);
    assert.equal(a.item(data(21000),p)[6].delta,.6);
    a.update(data(22000,0,100),0);
    assert.equal(a.fallbackCount,0);
    assert.equal(a.count,2);
    assert.ok(Math.abs(a.netMl-1/6)<1e-9);
});

test('Coarse fuel, stale idle and fresh mixed loads use the 1 L/h estimate',()=>{
    for(const kind of ['coarse','stale','mixed','missing','cold']) {
        const a=drive();
        for(let at=1000;at<=5000;at+=1000) {
            const lph=kind==='mixed' && at===4000 ? .8 : 1.4;
            a.update(data(at,0,700,{coolant:kind==='cold' ? 40 : 88}),0,
                kind==='missing' ? null : {at,lph,coarse:kind==='coarse'});
        }
        const start=kind==='stale' ? 8100 : 6000;
        if (kind==='stale') {
            a.update(data(6000,0,700),0);
            a.update(data(7200,0,700),0);
        }
        a.update(data(start),0,null,1);
        const m=a.item(data(start+1000),p)[6];
        assert.equal(m.fallback,true,kind);
        assert.equal(m.delta,2.6,kind);
    }
});

test('Old and invalid profiles use 1 ml. Cycle by one tenth and persist with no rounding drift',()=>{
    for(const value of [undefined,0,'1.1',null,Infinity,-1,2.1,.45]) {
        assert.equal(profile.normalize({restartMl:value}).restartMl,1);
    }
    const settings=profile.normalize();
    for(let i=0;i<16;i++) {
        profile.next(settings,'restartMl');
        const expected=i<10 ? (11+i)/10 : (i-5)/10;
        assert.equal(profile.normalize(JSON.parse(JSON.stringify(settings))).restartMl,expected);
    }
});

test('Parking shows one signed fuel balance across long and short stops, rounded only once',()=>{
    const Trip=require(src+'trip.js');
    const {balanceLabel}=require(src+'autostop.js');
    const trip=Object.assign(new Trip(),{km:15,elapsed:900000,parked:true,recorded:true});
    const a=drive();
    let at=500;
    function stop(ms) {
        a.update(data(at+=100,10,750),0);
        a.update(data(at+=100),0);
        const end=at+ms;
        while (at+1000<end) a.update(data(at+=1000),0);
        a.update(data(at=end,0,750),0);
    }
    assert.equal(trip.parkedCard(false,a)[6].stopNetMl,undefined);
    for (const [duration,net,label] of [[1800,-.5,'-0,5'],[7200,.5,'+0,5'],[1800,0,'0,0'],
        [3744,.04,'0,0'],[3744,.08,'+0,1']]) {
        stop(duration);
        const item=trip.parkedCard(false,a);
        assert.ok(Math.abs(item[6].stopNetMl-net)<1e-9);
        assert.equal(balanceLabel(item[6].stopNetMl),'Start/Stop    '+label+' мл');
        assert.ok(a.balance().startsWith(balanceLabel(item[6].stopNetMl)));
        assert.equal(strip.draw([item],444,126).length,444*126*4);
    }
    a.update(data(at+100,10,800),at+100);
    assert.equal(trip.parkedCard(false,a)[6].stopNetMl,undefined);
});

test('History keeps only the signed net and never borrows it from another drive',()=>{
    const history=require(src+'history.js');
    const {balanceLabel}=require(src+'autostop.js');
    const row={km:12,elapsed:100000};
    for (const n of [0,-1.25,13.5]) {
        const saved=history.clean({...row,stopNetMl:n});
        assert.equal(history.clean(JSON.parse(JSON.stringify(saved))).stopNetMl,n);
    }
    for (const n of [undefined,null,'2',NaN,Infinity]) {
        assert.equal(balanceLabel(history.clean({...row,stopNetMl:n}).stopNetMl),'Start/Stop    нет данных за поездку');
    }
});
