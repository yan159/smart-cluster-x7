'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const strip = require('../apps/yan_smart_cluster/src/strip.js');

test('Boundary values fit each card and stay inside the map', () => {
    const temps = [['OIL','-48°C'],['H2O','206°C'],['ATF','100°C']];
    const sport = [['BOOST','2.54bar'],['POWER','1166PS'],['TORQUE','1024Nm']];
    const trip = [['SPEED','330km/h'],['FUEL','99.9L/100'],['RANGE','4094km']];
    for (const [values, modes, style] of [[temps,['center','left','top','corners'],'warm'],
        [sport,['corners'],'sport'], [trip,['top'],'city']]) {
        for (const mode of modes) {
            const items = values.map(v => v.concat([0.6, style, false, mode]));
            for (const b of strip.layout(items,mode)) {
                const h = b.h || strip.height;
                assert.ok(b.x >= 0 && b.y >= 0 && b.x+b.w <= 1088 && b.y+h <= 480);
                const frame = strip.draw(b.items,b.w,h);
                assert.equal(frame.length, b.w*h*4);
                assert.equal(frame[3],0);
                assert.equal(frame[frame.length-1],0);
            }
        }
    }
});

test('Warm-up, target and Sport use distinct scales. Trip cards have no scale', () => {
    function rgb(style, night, level) {
        const trip = style === 'city' || style === 'highway';
        const item = trip ? ['FUEL','10.1L/100'] : style === 'sport' ? ['POWER','200kW'] : ['OIL','80°C'];
        const data = strip.draw([item.concat([level, style, night])],148);
        const i = (34*148+25)*4;
        return Array.from(data.slice(i,i+3));
    }
    assert.deepEqual(rgb('warm',false,1),[51,204,255]);
    assert.deepEqual(rgb('done',false,1),[75,229,159]);
    assert.deepEqual(rgb('sport',false,1),[255,74,55]);
    assert.deepEqual(rgb('warm',false,-1),[56,75,90]);
    for (const n of [0,1]) {
        assert.ok(rgb('warm',true,n).every((v,i) => v < rgb('warm',false,n)[i]));
    }
    for (const style of ['city','highway']) assert.deepEqual(rgb(style,false,0),rgb(style,false,1));
});

const appearance = require('../apps/yan_smart_cluster/src/appearance');
const profile = require('../apps/yan_smart_cluster/src/profile');

test('All placements and scales keep cards separated within the map, including fallback slots', () => {
    const cards = [['OIL','60°C'],['H2O','70°C'],['ATF','31°C']];
    const p = profile.normalize();
    let checked=0;
    for (const mode of ['corners','left','top']) for (const size of [124,148,172]) {
        for (let i=0;i<343;i++) {
            let n=i;
            const positions={};
            for (const row of cards) { positions[row[0]]=n%7; n=Math.floor(n/7); }
            p.comfortLook = appearance.normalize({size,positions},false);
            const items = appearance.decorate(cards.map(row=>row.concat([0.6,'warm',false,mode])),p,false);
            const boxes = strip.layout(items,'map');
            for (const a of boxes) {
                assert.ok(a.x>=284 && a.x+a.w<=804 && a.y>=24 && a.y+a.h<=390);
                for (const b of boxes) if (a!==b) {
                    assert.ok(a.x+a.w<=b.x || b.x+b.w<=a.x || a.y+a.h<=b.y || b.y+b.h<=a.y);
                }
            }
            checked++;
        }
    }
    assert.equal(checked,3087);
});

test('Background opacity leaves the digits clear. Minimal, M and Classic render differently', () => {
    const p = profile.normalize();
    const frame = (theme,opacity) => {
        p.comfortLook = appearance.normalize({theme,opacity},false);
        return strip.draw(appearance.decorate([['OIL','80°C',1,'done',false,'corners']],p,false),148);
    };
    const full = frame('Classic',100), dim = frame('Classic',60);
    assert.ok(full[(22*148+45)*4+3]>dim[(22*148+45)*4+3]);
    assert.ok(dim.some((v,i)=>i%4===3 && v===255 && full[i]===255 && i<148*30*4));
    assert.notDeepEqual(full,frame('Minimal',100));
    assert.notDeepEqual(full,frame('BMW M',100));
});

test('M Sport has four separate corners with any scale, theme or manual placement',()=>{
    const samples=[['BOOST','2.54bar',1],['POWER','1166PS',1],['TORQUE','1024Nm',1],['LONG','-1.50g',-1.5]];
    const p=profile.normalize();
    for (const size of [124,148,172]) for (const theme of ['Classic','BMW M','Minimal','M Sport']) {
        for (const slot of [0,1,2,3,4,5,6]) {
            p.sportLook=appearance.normalize({theme,size,positions:{LONG:slot,POWER:1,TORQUE:3}},true);
            const cards=appearance.decorate(samples.map(row=>row.concat(['sport',true,'corners',{pro:true,peak:1.1}])),p,true);
            const boxes=strip.layout(cards,'map');
            assert.equal(boxes.length,4);
            for (const a of boxes) {
                assert.ok(a.x>=284 && a.x+a.w<=804 && a.y>=24 && a.y+a.h<=390);
                assert.equal(strip.draw(a.items,a.iw,a.ih).length,a.iw*a.ih*4);
                for (const b of boxes) if (a!==b)
                    assert.ok(a.x+a.w<=b.x || b.x+b.w<=a.x || a.y+a.h<=b.y || b.y+b.h<=a.y);
            }
        }
    }
});

test('Dynamics and Diesel glyphs render at their limits, sign moves the G scale across zero',()=>{
    const p=profile.normalize({sportLook:{theme:'M Sport'}});
    function draw(key,value,level) {
        return strip.draw(appearance.decorate([[key,value,level,'sport',false,'corners']],p,true),148,42);
    }
    for (const row of [['GEAR','8',null],['RPM','8000rpm',1.33],['LONG','-1.50g',-1.5]])
        assert.equal(draw(...row).length,148*42*4);
    const pixel=(v,x)=>draw('LONG',v.toFixed(2)+'g',v)[(34*148+x)*4];
    assert.ok(pixel(-0.5,61)>pixel(0.5,61));
    assert.ok(pixel(0.5,87)<pixel(-0.5,87));
});
