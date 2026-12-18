'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Meter,card}=require('../apps/yan_smart_cluster/src/consumption.js');
const profile=require('../apps/yan_smart_cluster/src/profile.js');
const strip=require('../apps/yan_smart_cluster/src/strip.js');
const appearance=require('../apps/yan_smart_cluster/src/appearance.js');
const Session=require('../apps/yan_smart_cluster/src/session.js');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture() {
    const h={t:0,sent:[],open:0,closed:0};
    h.data=()=>({now:h.t,kmh:0,ready:true,rpm:850,time:{kmh:h.t,rpm:h.t}});
    h.builders={async buildTypedProxy(iface,instance) {
        assert.equal(iface,'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu');
        assert.equal(instance,'SystemFunctionsInternalTasuInst1');
        ++h.open;
        return {init(){},waitUntilAvailable(){},shutdown(){++h.closed;},
            _someIpProxy:{
                subscribe({name,onReceive}){assert.equal(name,'sendTasuResponse');h.recv=onReceive;},
                callMethod(method,payload){
                    assert.equal(method,'sendTasuRequest');
                    h.sent.push([h.t,payload.targetAddress,payload.serviceID,...payload.udsData]);
                    return h.verdict;
                }
            }};
    }};
    h.reply=(...bytes)=>h.recv({errorCode:'NO_ERROR',udsResponse:Buffer.from([0,0,0,0,0,0,0x12,0,0,...bytes])});
    h.m=new Meter(h.builders,()=>h.t);
    h.step=async (t,wanted=true)=>{h.t=t;h.m.update(h.data(),wanted);await tick();};
    return h;
}

test('DDE reads only fuel, once per second, rejecting old, multi-value or unrelated responses',async()=>{
    const h=fixture();
    await h.step(0);await h.step(1);
    assert.deepEqual(h.sent,[[1,18,34,68,86]]);
    h.reply(0x62,0x56,0x56,0,1);
    h.reply(0x62,0x44,0x56,0,1,2);
    h.recv({udsResponse:[0,0,0,0,0,0,0x13,0,0,0x62,68,86,0,24]});
    assert.equal(h.m.rate(h.data(),0),null);
    h.reply(0x62,68,86,0,24);
    assert.equal(h.m.rate(h.data(),0).toFixed(1),'1.2');
    assert.equal(h.m.rate(h.data(),2),null);
    await h.step(1000);assert.equal(h.sent.length,1);
    await h.step(1001);await h.step(2001);assert.equal(h.sent.length,2);
    h.t=2502;assert.equal(h.m.rate(h.data(),0),null);
    await h.step(3001);assert.equal(h.closed,1);
    await h.step(12001);assert.equal(h.open,1);
});

test('Fallback reads only OBD fuel rate, stops on a busy block, handles zero and invalid replies',async()=>{
    const h=fixture();
    await h.step(0);await h.step(1);
    h.reply(127,34,49);await h.step(1001);
    assert.deepEqual(h.sent[1],[1001,18,1,94]);
    h.reply(65,94,0,24);assert.equal(h.m.rate(h.data(),0).toFixed(1),'1.2');
    await h.step(2001);h.reply(65,94,0,0);assert.equal(h.m.rate(h.data(),0),0);
    await h.step(3001);h.reply(65,94,255,255);assert.equal(h.m.rate(h.data(),0),null);
    await h.step(13002);await h.step(13003);
    h.reply(127,1,33);await h.step(14003);
    assert.equal(h.sent.length,5);assert.equal(h.open,h.closed);
});

test('Disabled, no RPM, stale or stopped engine, late connect, queued call and stale callback emit nothing',async()=>{
    const h=fixture();
    await h.step(0,false);
    for (const rpm of [0,undefined,449]) h.m.update({...h.data(),rpm},true);
    h.m.update({...h.data(),now:2000},true);
    await tick();assert.equal(h.open,0);
    h.m.update(h.data(),true);h.m.stop();await tick();assert.equal(h.open,0);
    await h.step(1);h.m.update(h.data(),true);h.m.stop();await tick();assert.equal(h.sent.length,0);
    await h.step(2);await h.step(3);await h.step(4,false);h.reply(98,68,86,0,80);
    assert.equal(h.m.rate(h.data(),0),null);assert.equal(h.open,h.closed);
});

test('Busy transport and unresolved calls are never retried in a burst',async()=>{
    const h=fixture();
    h.verdict={TasuErrorEnum:'BUSY'};
    await h.step(0);await h.step(1);await h.step(9999);assert.equal(h.open,1);
    h.verdict=new Promise(()=>{});
    await h.step(10002);await h.step(10003);h.reply(98,68,86,0,24);
    await h.step(11004);assert.equal(h.m.rate(h.data(),0),null);
    await h.step(12004);assert.equal(h.sent.length,2);
    assert.equal(h.open,h.closed);
});

test('Hourly at idle, litres per 100 km from 5 km/h, independent average and missing values',()=>{
    const p=profile.normalize();
    assert.equal(p.fuelBar,false);
    assert.equal(card({kmh:0},p,9.4,1.2)[6].hourly,true);
    assert.equal(card({kmh:4.99},p,9.4,1.2)[1],'1.2');
    assert.equal(card({kmh:5},p,9.4,1.2)[1],'24.0');
    const row=card({kmh:68},p,9.4,8.568);
    assert.equal(row[1],'12.6');assert.equal(row[6].mean,'9.4');
    assert.equal(card({kmh:68},p,null,null)[1],'--');
    assert.equal(card({kmh:68},p,null,0)[1],'0.0');
    assert.equal(card({kmh:68},{...p,barCounter:'off'},9.4,0)[6].mean,null);
});

test('All four positions fit Sport Pro, custom slots and all sizes without covering the navigation pointer',()=>{
    for(const size of [124,148,172]) for(const barPosition of ['left','right','bottom','top']) {
        for(const slot of [0,1,2,3,4,5,6]) for(const layout of ['top','corners','left']) {
            const p=profile.normalize({size,barPosition,sportLook:{size,positions:{LONG:slot}}});
            const rows=['BOOST','POWER','TORQUE','LONG'].map(k=>[k,'1',1,'sport',false,layout]);
            rows.push(card({kmh:30},p,9.4,3));
            const boxes=strip.layout(appearance.decorate(rows,p,true),'map');
            assert.equal(boxes.length,5);
            for (const b of boxes) {
                assert.ok(b.x>=284 && b.x+b.w<=804 && b.y>=24 && b.y+b.h<=(b.items[0][0]==='FLOW' && barPosition==='bottom' ? 446 : 390));
                for (const other of boxes.concat({x:516,y:281,w:56,h:111})) if (b!==other) {
                    assert.ok(b.x+b.w<=other.x || other.x+other.w<=b.x || b.y+b.h<=other.y || other.y+other.h<=b.y);
                }
            }
        }
    }
});

test('Render every fuel format, idle and driving, with and without the BC',()=>{
    for (const barPosition of ['left','right','top','bottom']) for (const kmh of [0,10,100])
        for (const flow of [null,0,9.4,99.9,150]) for (const barCounter of ['off','bc2']) {
            const p=profile.normalize({barPosition,barCounter});
            const item=card({kmh},p,99.9,flow);
            const b=strip.layout([item],'map')[0];
            const frame=strip.draw([item],b.w,b.h);
            assert.equal(frame.length,b.w*b.h*4);assert.equal(frame[3],0);
        }
});

test('Bar follows the parked replacement and Waze but never holds BMW, never requests after OFF',async t=>{
    const h=fixture();let send,view,read,shown;
    const s=new Session(h.builders,v=>{view=v;},{
        now:()=>h.t,watch(_,cb){send=(k,v)=>cb(k,v,h.t);return ()=>{};},
        start(rows,fail,show){read=rows;shown=show;return ()=>{};}
    });
    t.after(()=>s.disable());
    s.enable();send('statusGearboxDrive',{statusActualStageDrive:'P'});
    send('statusCarSpeed2',{speedVehicleCentreOfGravity:0});
    send('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:3200});
    send('statusBordcomputerAverage',{consumptionAverage1BC1:94,consumptionAverage2BC2:117,statusUnitOfMeasurementConsumptionBC:1});
    s.press('fuelBar');s.press('replaceMap');
    assert.deepEqual(read('replacement'),[]);
    send('statusEngineTemperature',{temperatureEngineOilDrive:90});
    assert.deepEqual(read('replacement').map(i=>i[0]),['OIL','FLOW']);
    assert.equal(read('map')[1][6].mean,'9.4');
    await tick();assert.equal(h.open,0);
    s.press('barCounter');s.press('barPosition');
    assert.equal(read('map')[1][6].mean,'11.7');assert.equal(read('map')[1][5],'top');
    shown('map');s.check();await tick();s.check();await tick();
    h.reply(98,68,86,0,24);
    assert.equal(read('map')[1][1],'1.2');
    s.check();
    assert.match(view.flowInfo,/1.2 л.ч +DDE 4456/);
    assert.match(view.flowTest,/4456 OK/);
    s.press('fuelBar');await tick();assert.equal(h.open,h.closed);
    assert.equal(view.flowInfo,'Мгновенный расход    Выкл');
    s.press('fuelBar');send('statusGearboxDrive',{statusActualStageDrive:'D'});
    assert.deepEqual(read('replacement'),[]);
    assert.equal(read('map')[1][0],'FLOW');
    s.press('fuelBar');assert.equal(s.p.fuelBar,true);
    send('statusGearboxDrive',{statusActualStageDrive:'R'});
    assert.deepEqual(read('map'),[]);
    s.press('master');assert.equal(s.stopWatch,null);
});

test('One simulated hour at 5 checks per second stays within 3600 reads. No reads on shutdown',async()=>{
    const h=fixture();
    await h.step(0);
    for(let t=200;t<=3600000;t+=200) {
        await h.step(t);
        if(h.m.pending) h.reply(98,68,86,0,24);
    }
    assert.equal(h.sent.length,3600);
    assert.ok(h.sent.every(([at],i)=>!i || at-h.sent[i-1][0]>=1000));
    h.m.update({...h.data(),rpm:0},true);
    await tick();assert.equal(h.open,1);assert.equal(h.closed,1);
    await h.step(7200000,false);assert.equal(h.sent.length,3600);
});

test('After repeated failures the reader waits a minute and ignores old connections',async()=>{
    const h=fixture();
    h.verdict='BUSY';
    for(const t of [0,11000,22000]) {await h.step(t);await h.step(t+1);await tick();}
    await h.step(81000);assert.equal(h.sent.length,3);assert.equal(h.open,3);
    const old=h.recv;
    h.verdict=0;
    await h.step(83000);await h.step(83001);assert.equal(h.sent.length,4);
    old({udsResponse:[0,0,0,0,0,0,18,0,0,98,68,86,0,24]});
    assert.equal(h.m.rate(h.data(),0),null);
    h.reply(98,68,86,0,24);assert.ok(h.m.rate(h.data(),0)>0);
    h.m.stop();
});

test('D83 diesel volume rate uses 0.05 L/h units and speed, independently of BC mean',async()=>{
    const h=fixture();
    h.verdict={errorCode:'NO_ERROR'};
    await h.step(0);await h.step(1);
    const bytes=[0,0,0,0,0,0,0x12,0,0,0x62,0x44,0x56,0,32];
    h.recv({errorCode:'0',udsResponse:{data:Object.assign({length:bytes.length},bytes)}});
    const d={...h.data(),ready:false,gear:'D',kmh:20};
    const bar=card(d,profile.normalize(),8.1,h.m.rate(d,0));
    assert.equal(bar[1],'8.0');
    assert.equal(bar[6].mean,'8.1');
    assert.match(h.m.report(),/4456 OK/);
    await h.step(1001);
    h.reply(98,68,86,0,0);
    assert.equal(h.m.rate(d,0),null);
    assert.equal(h.m.rate(h.data(),0),0);
});

test('DDE 482D fallback after two refusals, signed offset, no unrelated DIDs or negative fuel',async()=>{
    const h=fixture();
    await h.step(0);await h.step(1);
    h.reply(127,34,49);
    await h.step(1001);h.reply(127,1,17);
    await h.step(2001);
    assert.deepEqual(h.sent,[[1,18,34,68,86],[1001,18,1,94],[2001,18,34,72,45]]);
    h.reply(98,68,86,0,20);
    assert.equal(h.m.rate(h.data(),0),null);
    h.reply(98,72,45,128,1);
    assert.equal(h.m.rate(h.data(),0),1);
    assert.equal(h.m.sample.coarse,true);
    assert.match(h.m.report(),/4456 NRC 31 +5E NRC 11 +482D OK/);
    await h.step(3001);
    h.reply(98,72,45,127,254);
    assert.equal(h.m.rate(h.data(),0),null);
    assert.match(h.m.report(),/482D диапазон/);
});

test('All three refusals trigger a minute of silence, then retry from the diesel source',async()=>{
    const h=fixture();
    await h.step(0);await h.step(1);h.reply(127,34,49);
    await h.step(1001);h.reply(127,1,49);
    await h.step(2001);h.reply(127,34,49);
    await h.step(62000);assert.equal(h.sent.length,3);
    await h.step(62001);await h.step(62002);
    assert.deepEqual(h.sent[3],[62002,18,34,68,86]);
});

test('A timeout advances after a pause, TASU failures keep the same source and back off',async()=>{
    const h=fixture();
    await h.step(0);await h.step(1);await h.step(2001);await h.step(12000);
    assert.match(h.m.report(),/4456 нет ответа/);
    assert.equal(h.sent.length,1);
    await h.step(12001);await h.step(12002);
    h.recv({errorCode:'APP_REQUEST_TEMPORARILY_NOT_ACCEPTED'});
    assert.match(h.m.report(),/5E TASU/);
    await h.step(22002);await h.step(22003);
    assert.deepEqual(h.sent[2],[22003,18,1,94]);
    h.reply(65,94,0,20);
    assert.equal(h.m.rate(h.data(),0),1);
});

test('The bottom strip starts below the X7 Waze marker with identical timer geometry',()=>{
    const timer=require('../apps/yan_smart_cluster/src/autostop.js');
    const expected={bottom:[322,400,444,46],top:[322,24,444,46],left:[284,336,232,54],right:[572,336,232,54]};
    for (const barPosition of Object.keys(expected)) {
        const p=profile.normalize({barPosition});
        for (const row of [card({kmh:20},p,8,1.2),timer.card(4000,null,p,false)]) {
            const b=strip.layout([row],'map')[0];
            assert.deepEqual([b.x,b.y,b.w,b.h],expected[barPosition]);
            assert.ok(b.y+b.h<=480);
        }
    }
});

test('One persistent selector cycles the four approved styles independently of position and counters',()=>{
    const p=profile.normalize({barPosition:'left',barCounter:'off',barStyle:'old'});
    for(const style of ['classic','performance','line','wings','classic']) {
        assert.equal(p.barStyle,style);
        assert.deepEqual(profile.normalize(JSON.parse(JSON.stringify(p))),p);
        assert.equal(p.barPosition,'left');
        assert.equal(p.barCounter,'off');
        assert.equal(p.stopTimer,false);
        assert.equal(p.fuelBar,false);
        profile.next(p,'barStyle');
    }
});

test('Each fuel style keeps units, missing readings, average, night mode and Start/Stop within the existing frame',()=>{
    const timer=require('../apps/yan_smart_cluster/src/autostop.js');
    for (const barPosition of ['left','right','top','bottom']) for (const night of [true,false]) {
        const styles=new Set();
        for(const barStyle of ['classic','performance','line','wings']) {
            const p=profile.normalize({barPosition,barStyle,night:true});
            const render=item=>{
                const box=strip.layout([item],'map')[0];
                const pixels=strip.draw(box.items,box.w,box.h);
                assert.equal(item[6].barStyle,barStyle);
                assert.equal(pixels.length,box.w*box.h*4);
                return pixels;
            };
            styles.add(render(card({kmh:100,night},p,8,16.8)).toString('base64'));
            for(const kmh of [0,100]) for(const level of [null,0,8.8,88.8,999]) {
                for(const barCounter of ['off','bc2']) render(card({kmh,night},{...p,barCounter},99.9,level));
            }
            for(const rate of [null,.3,2.5]) for(const ms of [250,2000,3600,18000,140000,999999]) {
                render(timer.card(ms,rate,p,night));
            }
        }
        assert.equal(styles.size,4);
    }
});

test('Fuel wings mirror the classic cyan, blue and red end marker, while timer phases stay distinct',()=>{
    const timer=require('../apps/yan_smart_cluster/src/autostop.js');
    for(const barPosition of ['bottom','left']) {
        const p=profile.normalize({barPosition,barStyle:'wings'});
        const row=item=>{
            const b=strip.layout([item],'map')[0];
            const bytes=strip.draw(b.items,b.w,b.h);
            const y=barPosition==='left'?42:23;
            const pixel=x=>Array.from(bytes.slice((b.w*y+x)*4,(b.w*y+x)*4+3));
            const start=barPosition==='left'?5:item[6].stop?39:69;
            const count=barPosition==='left'?13:10;
            return Array.from({length:count},(_,i)=>{
                const x=b.w/2+start+i*7+3;
                assert.deepEqual(pixel(x),pixel(b.w-x-1));
                return pixel(x);
            });
        };
        const full=row(card({kmh:100},p,8,20));
        assert.deepEqual(full[0],[35,214,255]);
        assert.ok(full[full.length-2][1]<130);
        assert.deepEqual(full[full.length-1],[253,52,68]);
        const half=row(card({kmh:100},p,8,10));
        assert.deepEqual(half[Math.round(half.length/2)-1],[253,52,68]);
        assert.ok(row(card({kmh:100},p,8,0)).every(c=>c.join()==='59,76,94'));
        for(const [ms,c] of [[1000,[255,80,86]],[2000,[255,190,55]],[4000,[57,232,150]]]) {
            assert.deepEqual(row(timer.card(ms,1,p,false))[0],c);
        }
    }
});
