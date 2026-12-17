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
