'use strict';

// Five columns, seven bits per column. Bit zero is the top row.
const glyph = {
    '0': [62,65,65,65,62], '1': [0,66,127,64,0], '2': [98,81,73,73,70],
    '3': [34,65,73,73,54], '4': [24,20,18,127,16], '5': [39,69,69,69,57],
    '6': [62,73,73,73,50], '7': [1,113,9,5,3], '8': [54,73,73,73,54],
    '9': [38,73,73,73,62], '-': [8,8,8,8,8], '°': [6,9,9,6,0],
    A: [126,9,9,9,126], C: [62,65,65,65,34], F: [127,9,9,9,1],
    H: [127,8,8,8,127], I: [0,65,127,65,0], L: [127,64,64,64,64],
    O: [62,65,65,65,62], T: [1,1,127,1,1]
};
const names = { oil: 'OIL', coolant: 'H2O', atf: 'ATF' };
const width = 444, height = 42;

function rows(data, enabled) {
    return Object.keys(names).filter(k => enabled[k] && Number.isInteger(data[k]))
        .map(k => [names[k], String(data[k]) + '°C']);
}

function draw(items) {
    const pixels = Buffer.alloc(width * height * 4);
    function rect(x, y, w, h, color) {
        for (let row = y; row < y + h; row++) {
            const start = (row * width + x) * 4;
            pixels.fill(color, start, start + w * 4);
        }
    }
    function text(str, x, y, scale, color) {
        for (const ch of str) {
            glyph[ch].forEach((bits, col) => {
                for (let i = 0; i < 7; i++) {
                    if (bits & (1 << i)) rect(x + col * scale, y + i * scale, scale, scale, color);
                }
            });
            x += 6 * scale;
        }
    }
    const dark = Buffer.from([7, 18, 30, 220]);
    const cyan = Buffer.from([103, 208, 255, 255]);
    const white = Buffer.from([247, 250, 255, 255]);
    let x = (width - 148 * items.length) / 2;
    items.forEach(pair => {
        rect(x + 2, 1, 144, 40, dark);
        rect(x + 2, 1, 3, 40, cyan);
        text(pair[0], x + 11, 14, 2, cyan);
        text(pair[1], x + 140 - 18 * pair[1].length, 10, 3, white);
        x += 148;
    });
    return pixels;
}

module.exports = { rows, draw, width, height };
