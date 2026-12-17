'use strict';

const { index, pixels } = require('./art.js');
const names = { oil: 'OIL', coolant: 'H2O', atf: 'ATF' };
const width = 444, height = 42;

function rows(data, enabled) {
    return Object.keys(names).filter(k => enabled[k] && Number.isInteger(data[k]))
        .map(k => [names[k], String(data[k]) + '°C']);
}

function layout(items) {
    const mode = items[0][5] || 'top';
    if (mode === 'top') return [{ x:322, y:24, w:width, items }];
    const pos = mode === 'left' ? [[322,112],[322,164],[322,216]] :
        [[322,24],[618,24],[618,338]];
    const slots = { OIL:0, H2O:1, ATF:2, BOOST:0, POWER:1, TORQUE:2 };
    return items.map(item => {
        const xy = pos[slots[item[0]]];
        return { x:xy[0], y:xy[1], w:148, items:[item] };
    });
}

function draw(items, size) {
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
                    rgba[off] = 17 - row / 4 + edge * 0.82;
                    rgba[off+1] = 35 - row / 2 + edge * 0.94;
                    rgba[off+2] = 51 - row / 2 + edge * 1.12;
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
        mask('card', x+2, 1);
        mask(key, x+12, 5, white);
        const parts = /^(-?[0-9.]+)(.*)$/.exec(label);
        const digits = Array.from(parts[1], c => '29'+c);
        const unit = Array.from(parts[2], c => '18'+c);
        const len = digits.concat(unit).reduce((n,k) => n + index[k][1], 0) + 4;
        let cursor = x + 46 + Math.floor((94-len)/2);
        for (const k of digits) cursor += mask(k, cursor, 3, white);
        cursor += 4;
        for (const k of unit) cursor += mask(k, cursor, 3, silver);
        const end = Math.max(0, Math.min(1, level === undefined ? 1 : level)) * 114;
        for (let i = 0; i < 114; i++) {
            const color = i < end ? accent : [50,69,84];
            for (const y of [34,35]) {
                const off = (y * width + x + 17 + i) * 4;
                rgba[off] = color[0];
                rgba[off+1] = color[1];
                rgba[off+2] = color[2];
                rgba[off+3] = 255;
            }
        }
    }
    items.forEach((item, i) => drawCard(item, (width - 148 * items.length) / 2 + i * 148));
    return rgba;
}

module.exports = { rows, draw, layout, width, height };
