'use strict';

const { index, pixels } = require('./art.js');
const names = { oil: 'OIL', coolant: 'H2O', atf: 'ATF' };
const width = 444, height = 42;

function rows(data, enabled) {
    return Object.keys(names).filter(k => enabled[k] && Number.isInteger(data[k]))
        .map(k => [names[k], String(data[k]) + '°C']);
}

function layout(items, view) {
    if (view === 'center') {
        const w = 200 * items.length;
        return [{ x:(1088-w)/2, y:180, w, h:120, items }];
    }
    const mode = items[0][5] || 'top';
    if (mode === 'top') return [{ x:322, y:24, w:width, items }];
    const pos = mode === 'left' ? [[284,112],[284,164],[284,216]] :
        [[322,24],[618,24],[618,338]];
    const slots = { OIL:0, H2O:1, ATF:2, BOOST:0, POWER:1, TORQUE:2 };
    return items.map(item => {
        const xy = pos[slots[item[0]]];
        return { x:xy[0], y:xy[1], w:148, items:[item] };
    });
}

function draw(items, size, boxHeight) {
    const large = boxHeight === 120;
    const height = large ? 120 : 42;
    const step = large ? 200 : 148;
    const width = size || 444;
    const rgba = Buffer.alloc(width * height * 4);
    function mask(key, x, y, ink) {
        const [start, w, h] = index[key];
        for (let row = 0; row < h; row++) {
            for (let col = 0; col < w; col++) {
                const a = pixels[start + row * w + col];
                if (!a) continue;
                const off = ((row + y) * width + x + col) * 4;
                if (ink) {
                    for (let i = 0; i < 3; i++) {
                        rgba[off+i] += Math.round((ink[i] - rgba[off+i]) * a / 255);
                    }
                    rgba[off+3] = Math.max(rgba[off+3], a);
                } else {
                    const edge = Math.max(0, a - 190);
                    const shade = 40 * row / h;
                    rgba[off] = 17 - shade / 4 + edge * 0.82;
                    rgba[off+1] = 35 - shade / 2 + edge * 0.94;
                    rgba[off+2] = 51 - shade / 2 + edge * 1.12;
                    rgba[off+3] = Math.min(232, Math.round(a * 1.15));
                }
            }
        }
        return w;
    }

    function drawCard(item, x) {
        const [key, label, level, style, night] = item;
        const tone = color => night ? color.map(v => Math.round(v * 0.62)) : color;
        const white = tone([250,252,255]), silver = tone([214,230,244]);
        const accent = tone(style === 'sport' ? [255,74,55] :
            style === 'done' ? [75,229,159] : [51,204,255]);
        if (large) {
            mask('big', x+5, 1);
            mask('big'+key, x+79, 6, accent);
        } else {
            mask('card', x+2, 1);
            mask(key, x+12, 5, white);
        }
        const parts = /^(-?[0-9.]+)(.*)$/.exec(label);
        const digits = Array.from(parts[1], c => (large ? '54' : '29')+c);
        const unit = Array.from(parts[2], c => (large ? '26' : '18')+c);
        const len = digits.concat(unit).reduce((n,k) => n + index[k][1], 0) + 4;
        const baseline = large ? 44 : 3;
        let cursor = x + (large ? Math.floor((200-len)/2) : 46 + Math.floor((94-len)/2));
        for (const k of digits) cursor += mask(k, cursor, baseline, white);
        cursor += 4;
        for (const k of unit) cursor += mask(k, cursor, baseline, silver);
        const track = large ? 150 : 114;
        const end = Math.max(0, Math.min(1, level === undefined ? 1 : level)) * track;
        for (let i = 0; i < track; i++) {
            const color = i < end ? accent : [50,69,84];
            for (const y of (large ? [103,104,105,106] : [34,35])) {
                const off = (y * width + x + (large ? 25 : 17) + i) * 4;
                rgba[off] = color[0];
                rgba[off+1] = color[1];
                rgba[off+2] = color[2];
                rgba[off+3] = 255;
            }
        }
    }
    items.forEach((item, i) => drawCard(item, (width - step * items.length) / 2 + i * step));
    return rgba;
}

module.exports = { rows, draw, layout, width, height };
