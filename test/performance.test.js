'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const root='../apps/yan_smart_cluster/src/';
const strip=require(root+'strip');
const appearance=require(root+'appearance');
const {normalize}=require(root+'profile');
const Model=require(root+'model');
const {Readings}=require(root+'signals');
const fuel=require(root+'consumption');
const timer=require(root+'autostop');
const theme='M Performance';
const perf=()=>normalize({enabled:true,sportLook:{theme},comfortLook:{theme}});
const sport=()=>[['BOOST','2.54bar',1],['POWER','1166PS',1.2],['TORQUE','1024Nm',1.3],['LONG','-1.50g',-1.5]];
const warm=()=>[['OIL','-48°C',-.6],['H2O','206°C',2]];
const paint=b=>strip.draw(b.items,b.iw||b.w,b.ih||b.h);

test('M Performance is optional, independently selectable, persistent and resettable',()=>{
    const p=normalize(), edit=new appearance.Editor();
    assert.equal(p.comfortLook.theme,'Classic');
    assert.equal(p.sportLook.theme,'BMW M');
    for(let i=0;i<4;i++) edit.press(p,'theme');
    assert.equal(p.comfortLook.theme,theme);
    assert.equal(p.sportLook.theme,'BMW M');
    edit.press(p,'editLook');
    for(let i=0;i<3;i++) edit.press(p,'theme');
    assert.equal(p.sportLook.theme,theme);
    assert.deepEqual(normalize(JSON.parse(JSON.stringify(p))),p);
    edit.press(p,'resetLook');
    assert.equal(p.comfortLook.theme,theme);
    assert.equal(p.sportLook.theme,'BMW M');
});

test('Same arms for temperatures and sport, bolt-on short gauges, current bars untouched',()=>{
    const p=perf();
    for(const size of [124,148,172]) for(const night of [false,true]) for(const barPosition of ['bottom','top','left','right']) {
        Object.assign(p,{barPosition,night:true});
        p.comfortLook.size=p.sportLook.size=size;
        const a=warm(), b=sport();
        for(const bar of [fuel.card({kmh:87,night},p,8,14.616),timer.card(1000,1,p,night),timer.card(8000,1,p,night)]) {
            const original=strip.layout([bar],'map')[0];
            const boxes=[];
            for(const view of ['map','center']) for(const values of [a,b]) {
                const rows=values.map(row=>row.concat([values===b?'sport':'warm',night,'corners']));
                const [arcs,flow]=strip.layout(appearance.decorate(rows.concat([bar]),p,values===b),view);
                assert.equal(paint(arcs).length,arcs.iw*arcs.ih*4);
                assert.ok(arcs.x>=284 && arcs.x+arcs.w<=804 && arcs.y>=24 && arcs.y+arcs.h<=390);
                assert.ok(arcs.y+arcs.h<=flow.y || flow.y+flow.h<=arcs.y || arcs.x+arcs.w<=flow.x);
                if(view==='map') {
                    assert.ok(arcs.x+arcs.w<530);
                    boxes.push([arcs.x,arcs.y,arcs.w,arcs.h]);
                }
                assert.deepEqual([flow.x,flow.y,flow.w,flow.h],[original.x,original.y,original.w,original.h]);
                assert.deepEqual(paint(flow),paint(original));
            }
            assert.deepEqual(boxes[0],boxes[1]);
        }
    }
});

test('Same pixels on long arms, no clipped glyphs at sensor extremes',()=>{
    const p=perf();
    function image(values,mode) {
        const items=appearance.decorate(values.map(v=>v.concat([mode,false,'top'])),p,mode==='sport');
        const b=strip.layout(items,'map')[0], pixels=paint(b);
        for(let y=0;y<b.ih;y++) for(const x of [0,b.iw-1]) assert.equal(pixels[(y*b.iw+x)*4+3],0);
        return pixels;
    }
    const a=image(warm(),'warm'), b=image([['POWER','1166PS',-.6],['TORQUE','1024Nm',2]],'sport');
    assert.deepEqual(a.subarray(36*234*4,249*234*4),b.subarray(36*234*4,249*234*4));
    image(sport(),'sport');
    image(warm().concat([['ATF','206°C',1]]),'warm');
});

test('Power and torque on overrun, true zeros and unavailable samples are distinct',()=>{
    const p=perf(), signals=new Readings(), model=new Model();
    const samples=(tr,rpm,pressure,at=0)=>{
        signals.receive('statusActualValueTorque2',{actualValueTorqueCrankshaft:tr},at);
        signals.receive('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:rpm},at);
        signals.receive('statusSwitchDriveDynamicSport2',{displayBoostPressure:pressure},at);
        signals.receive('statusNewCurrentUnitsStatusExt',{unitOfMeasurementAirPressure:'BAR'},at);
        signals.receive('statusCarSpeed2',{speedVehicleCentreOfGravity:3008},at);
    };
    function values(t) {
        const rows=model.sportCards(signals.read(t),p);
        const box=strip.layout(appearance.decorate(rows,p,true),'map')[0];
        assert.equal(paint(box).length,234*304*4);
        return rows.map(v=>v[1]);
    }
    samples(2047,0,0);
    model.trip.acceleration=0;
    assert.deepEqual(values(0),['0.00bar','0kW','0Nm','0.00g']);
    samples(1900,6800,0);
    p.sportView='pro';
    assert.deepEqual(values(0),['0.00bar','0kW','0Nm','0.00g']);
    assert.equal(signals.read(0).torque,null);
    assert.deepEqual(values(2600),['-bar','-kW','-Nm','-g']);
    samples(4095,65535,255,3000);
    assert.deepEqual(values(3000).slice(0,3),['-bar','-kW','-Nm']);
    samples(1900,6800,0,3100);
    signals.receive('statusEngineSpeed2',{actualValueRPMEngineCrankshaft:8000},4000);
    assert.equal(values(4000)[1],'-kW');
    p.boost=false;
    assert.deepEqual(values(4000).slice(0,2),['-kW','0Nm']);
    p.sportView='dynamics';
    assert.equal(model.sportCards(signals.read(4000),p)[0][0],'RPM');
});
