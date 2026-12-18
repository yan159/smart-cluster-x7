'use strict';

const { index, pixels } = require('./art.js');
const barStyles = require('./bar.js');
const performance = require('./performance.js');
const { rounded } = require('./autostop.js');
const names = { oil: 'OIL', coolant: 'H2O', atf: 'ATF' };
const width = 444, height = 42;

function rows(data, enabled) {
    return Object.keys(names).filter(k => enabled[k] && Number.isInteger(data[k]))
        .map(k => [names[k], String(data[k]) + '°C']);
}

function layout(items, view) {
    const bar = items.find(i=>i[0] === 'FLOW');
    if (!bar) return cards(items,view);
    const position = bar[5];
    const compact = position === 'left' || position === 'right';
    const box = {x:compact ? (position === 'left' ? 284 : 572) : 322,
        // The X7 Waze pointer can sit in the former y=342..387 strip.
        y:compact ? 336 : position === 'top' ? 24 : 400,
        w:compact ? 232 : 444, h:compact ? 54 : 46, items:[bar]};
    const rest = items.filter(i=>i!==bar);
    return (rest.length ? cards(rest,view,position) : []).concat(box);
}

function cards(items,view,position) {
    if (performance.supports(items)) return performance.layout(items,view,position);
    if (items[0][0]==='TRIP') return [{x:296,y:126,w:496,h:141,iw:444,ih:126,items}];
    if (view === 'center') {
        const w = 200 * items.length;
        return [{ x:(1088-w)/2, y:180, w, h:120, items }];
    }
    const mode = items[0][5] || 'top';
    const w = (items[0][7] || {}).size || 148;
    const h = Math.round(42*w/148);
    const full = w * 3, x = (1088-full)/2;
    const custom = items.some(item=>item[7] && item[7].slot);
    if (position !== 'top' && !custom && mode === 'top' && items.length <= 3) return [{ x, y:24, w:full, h, iw:444, ih:42, items }];
    const anchors = [null,[x,24],[x+w,24],[x+2*w,24],[x,338],[x+2*w,338],
        [284,164],[284,164-h-10],[284,164+h+10]];
    const slots = { OIL:0, H2O:1, ATF:2, BOOST:0, POWER:1, TORQUE:2, RPM:0, GEAR:1, LONG:3 };
    // Reserve the entire strip. Reflow only cards that would cover it.
    const used = new Set(({top:[1,2,3],bottom:[4,5],left:[4],right:[5]})[position] || []);
    const selected = items.map(item=>{
        const slot = (item[7] || {}).slot;
        if (!slot || used.has(slot)) return 0;
        used.add(slot);
        return slot;
    });
    return items.map((item,i) => {
        const n = item[3] === 'diesel' || slots[item[0]] === undefined ? i : slots[item[0]];
        const pref = (mode === 'left' ? [7,6,8] : mode === 'top' ? [1,2,3,5] : [1,3,5,4])[n];
        const alternatives = position === 'top' ? [4,5,6,7,8] : [1,3,5,2,4,6,7,8];
        const slot = selected[i] || [pref].concat(alternatives).find(id=>id && !used.has(id));
        used.add(slot);
        const xy = anchors[slot];
        return { x:xy[0], y:xy[1], w, h, iw:148, ih:42, items:[item] };
    });
}

function draw(items, size, boxHeight) {
    if (performance.supports(items)) return performance.draw(items);
    const large = boxHeight === 120;
    const flow = items[0][0] === 'FLOW';
    const trip = items[0][0] === 'TRIP';
    const height = trip ? 126 : flow ? boxHeight : large ? 120 : 42;
    const step = large ? 200 : 148;
    const width = size || 444;
    const look = items[0][7] || { theme:'BMW M',opacity:100 };
    const mStyle = flow || trip || look.theme === 'M Sport';
    const minimal = !mStyle && look.theme === 'Minimal', motorsport = !mStyle && look.theme === 'BMW M';
    const rgba = Buffer.alloc(width * height * 4);
    function mask(key, x, y, ink) {
        const [start, w, h] = index[key];
        if (x < 0 || y < 0 || x+w > width || y+h > height) throw new RangeError('Widget outside frame');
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
                    const edge = minimal ? 0 : Math.max(0, a - 190);
                    const shade = 40 * row / h;
                    rgba[off] = 13 - shade / 5 + edge * 0.8;
                    rgba[off+1] = 26 - shade / 2 + edge * 0.96;
                    rgba[off+2] = 39 - shade / 2 + edge * 1.14;
                    if (mStyle) {
                        const light = Math.round(19*(1-row/h) + 8*(1-col/w));
                        rgba[off] = 3 + light + edge*0.50;
                        rgba[off+1] = 8 + light + edge*0.64;
                        rgba[off+2] = 15 + light + edge*0.81;
                    }
                    if (minimal) rgba[off] = rgba[off+1] = rgba[off+2] = 8;
                    if (motorsport && col < 4 && !large) {
                        const band = [[65,185,251],[69,93,222],[243,54,74]][Math.floor(row*3/h)];
                        rgba.set(band,off);
                    }
                    rgba[off+3] = Math.round(Math.min(244,a*1.24)*look.opacity/100);
                }
            }
        }
        return w;
    }

    if (flow || trip) {
        const [,value,level,,night,,meta] = items[0];
        const compact = width === 232;
        const tone = rgb=>night ? rgb.map(n=>Math.round(n*.62)) : rgb;
        const white=tone([248,251,255]), gray=tone([203,219,235]);
        const band = [[35,214,255],[45,92,234],[253,52,68]].map(tone);
        function pixel(x,y,c) {
            const off=(y*width+x)*4;
            rgba.set(c,off);
            rgba[off+3]=255;
        }
        function digits(label,size,x,y,color) {
            for (const letter of label) x+=mask(size+letter,x,y,color)-5;
            return x;
        }
        if (trip) {
            mask('tripPanel',0,0);
            const accent=tone([107,208,255]), line=tone([58,78,96]);
            const measure=(text,size)=>Array.from(text).reduce((sum,c)=>sum+index[size+c][1]-5,0);
            for (let y=0;y<5;y++) for (let x=0;x<36;x++) pixel(19+x-y,y,band[Math.floor(x/12)]);
            for (let x=16;x<428;x++) pixel(x,40,line);
            for (const x of [144,300]) for (let y=53;y<113;y++) pixel(x,y,line);
            for (let y=11;y<34;y++) for (let x=17;x<40;x++) pixel(x,y,accent);
            mask('tripPark',23,9,tone([7,22,37]));
            mask('tripTitle',52,11,white);
            if (meta.partial) mask('tripPartial',108,15,tone([255,197,89]));
            if (meta.stops) {
                let right=424;
                if (Number.isFinite(meta.stopNetMl)) {
                    const n=rounded(meta.stopNetMl);
                    const color=n<0 ? tone([255,105,112]) : n>0 ? tone([69,232,159]) : white;
                    const text=Math.abs(n)<1000 ? n.toFixed(1) : String(Math.round(n));
                    right-=index.stopML[1];
                    mask('stopML',right,13,gray);
                    right-=measure(text,23)+5;
                    digits(text,23,right,2,color);
                    if (n>0) {
                        right-=index.stopPlus[1]+2;
                        mask('stopPlus',right,8,color);
                    }
                    right-=16;
                }
                // Preserve the balance and PARTIAL label even for long trips.
                const x=right-measure(meta.stops,23);
                if (x-index.tripStop[1]-9 >= (meta.partial ? 176 : 105)) {
                    digits(meta.stops,23,x,2,accent);
                    right=x-9;
                }
                mask('tripStop',right-index.tripStop[1],14,gray);
            }
            for (const [cx,icon,text,unit] of [[73,'DIST',meta.distance,'tripDistance'],
                [222,'TIME',meta.time,null],[370,'SPEED',meta.speed,'tripSpeed']]) {
                const size=measure(text,31)>125 ? 23 : 31;
                const prefix=icon==='SPEED' && text!=='--' ? index.mean[1]+4 : 0;
                const w=prefix+measure(text,size)+(unit ? index[unit][1]+6 : 0);
                const start=cx-Math.round(w/2);
                mask(icon,cx-15,47,accent);
                if (prefix) mask('mean',start,88,gray);
                const x=digits(text,size,start+prefix,82,white);
                if (unit) mask(unit,x+6,93,gray);
            }
            return rgba;
        }
        if (barStyles.draw(items[0],{compact,mask,digits,pixel,tone,white,gray,band})) return rgba;
        mask(compact ? 'flowCompact':'flowWide',0,0);
        for (let r=0;r<4;r++) for (let i=0;i<21;i++) pixel(21+i-r,r,band[Math.floor(i/7)]);
        if (meta.stop) {
            const accent=tone([[255,80,86],[255,190,55],[57,232,150]][meta.phase]);
            const y=compact ? 3 : 5, size=compact ? 23 : 31;
            mask(meta.fallback ? 'stopEst' : 'stopA',12,y+10,accent);
            const elapsed=digits(value,size,54,y,white);
            mask('stopS',elapsed+4,y+11,gray);
            const track=tone([65,79,95]);
            const segments=20, step=compact ? 10 : 9;
            const filled=meta.phase===2 ? segments : Math.min(segments-1,Math.max(1,Math.floor(level*segments)));
            for (let i=0;i<segments;i++) {
                for (let r=0;r<(compact ? 7 : 13);r++) for (let j=0;j<step-2;j++) {
                    pixel((compact ? 18 : 134)+i*step+j-Math.floor(r/2),(compact ? 39 : 17)+r,
                        i<filled ? accent : track);
                }
            }
            const gain=meta.phase===2, ml=meta.ml;
            let x=compact ? 121 : 324;
            x+=mask('stopApprox',x,y+7,gray)+2;
            if (gain && ml>0) x+=mask('stopPlus',x,y+7,accent)+2;
            const text=gain ? (ml<100 ? ml.toFixed(1) : String(Math.floor(ml))) : meta.delta.toFixed(1);
            x=digits(text,compact || text.length>3 ? 23 : 31,x,y,accent);
            mask(ml!==null ? 'stopML':'stopS',x+4,y+11,gray);
            return rgba;
        }
        mask('FUEL',10,compact ? 10:8,white);
        const n=compact ? 18 : meta.mean===null ? 22 : 16, step=compact ? 9 : 8;
        const count=level>0 ? Math.min(n,Math.max(1,Math.round(level*n))) : 0;
        const track=tone([59,76,94]);
        for (let i=0;i<n;i++) {
            const color=i>=count ? track : barStyles.segmentColor(i,count,n,band);
            for (let r=0;r<(compact ? 7:13);r++) for (let j=0;j<step-2;j++) {
                pixel((compact ? 40:52)+i*step+j-Math.floor(r/2),(compact ? 39:17)+r,color);
            }
        }
        const baseline=compact ? 2 : 5;
        const primary=compact ? (meta.mean===null ? 31 : 23) : 31;
        const start=compact ? (meta.mean===null ? 68 : 41) : (meta.mean===null ? 242 : 196);
        const x=digits(value,primary,start,baseline,white);
        mask(meta.hourly ? 'hourly':'per100',x+5,baseline+12,gray);
        if (meta.mean!==null) {
            const divider=compact ? 154 : meta.hourly ? 290 : 337;
            for (let y=baseline+7;y<=baseline+29;y++) pixel(divider,y,track);
            let pos=divider+6;
            pos+=mask('mean',pos,baseline+7,gray)+2;
            pos=digits(meta.mean,23,pos,baseline,gray);
            if (meta.hourly && !compact) mask('per100',pos+4,baseline+12,gray);
        }
        return rgba;
    }

    function drawCard(item, x) {
        const [key, label, level, style, night] = item;
        const tone = color => night ? color.map(v => Math.round(v * 0.62)) : color;
        const plain = level === null || style === 'city' || style === 'highway' || style === 'travel';
        const white = tone([250,252,255]), silver = tone([214,230,244]);
        const heat = Math.max(0,Math.min(1,((Number.isFinite(level) ? level : 1)-0.45)/0.55));
        const accent = tone(style === 'sport' ? (motorsport || mStyle ? [255,74,55] : [255,175,87]) :
            style === 'done' ? [75,229,159] : [51,Math.round(174+30*heat),255]);
        if (large) {
            mask(mStyle ? 'mBig' : 'big', x+5, 1);
            const eta = item[6] && item[6].eta;
            mask('big'+key, x+(eta ? 34 : 79), 6, accent);
            if (eta) {
                let pos = x+85+mask('about',x+84,15,silver);
                for (const digit of String(eta)) pos += mask('18'+digit,pos,8,white);
                mask('minutes',pos+3,17,silver);
            }
        } else {
            mask(mStyle ? 'mCard' : 'card', x+2, 1);
            if (key === 'REST') {
                mask('REST',x+18,6,tone([255,194,80]));
                mask('break',x+56,11,white);
                return;
            }
            if (key === 'WARM') {
                mask('H2O',x+19,6,accent);
                mask('warmDone',x+59,11,accent);
                return;
            }
            mask(key, x+(key === 'GEAR' ? 48 : 11), key === 'GEAR' ? 3 : plain ? 6 : 4, mStyle ? tone([188,222,255]) :
                plain ? tone([143,214,252]) : white);
        }
        const parts = /^(-?[0-9.:]+)(.*)$/.exec(label);
        const digits = Array.from(parts[1], c => (large ? '54' : '29')+c);
        const unit = Array.from(parts[2], c => (large ? '26' : '18')+c);
        const len = digits.concat(unit).reduce((n,k) => n + index[k][1], 0) + 4;
        const baseline = large ? 44 : plain && key !== 'GEAR' ? 5 : 3;
        let cursor = x + (key === 'GEAR' ? 81 : large ? Math.floor((200-len)/2) : 46 + Math.floor((94-len)/2));
        for (const k of digits) cursor += mask(k, cursor, baseline, white);
        cursor += 4;
        for (const k of unit) cursor += mask(k, cursor, baseline, silver);
        function point(col,row,color) {
            const at = (row*width+x+col)*4;
            rgba.set(color,at);
            rgba[at+3] = 255;
        }
        if (mStyle) {
            const ribbon = [[64,196,253],[45,91,224],[255,54,67]].map(tone);
            const n = large ? 6 : 4;
            for (let r=0;r<n;r++) for (let i=0;i<n*3;i++) {
                point((large ? 18 : 13)+n-r+i, (large ? 1 : 0)+r,ribbon[Math.floor(i/n)]);
            }
        }
        if (key === 'GEAR') {
            const selected = Number(label);
            for (let i=1;i<=8;i++) {
                const ink = tone(i===selected ? [65,206,255] : [63,83,98]);
                for (let row=33;row<=36;row++) for (let dx=0;dx<11;dx++) point(20+(i-1)*14+dx,row,ink);
            }
            return;
        }
        if (key === 'LONG') {
            const center=74, length=Math.round(Math.min(1,Math.abs(level))*55);
            const ink = tone(level<0 ? [255,102,61] : [57,206,255]);
            const track = tone([62,83,104]);
            for (let i=-55;i<=55;i++) {
                const active = Math.abs(i)<=length && i*level>0;
                if (i%5) for (let row=32;row<=36;row++) point(center+i,row,active ? ink : track);
            }
            for (let row=30;row<=38;row++) point(center,row,white);
            return;
        }
        // Only gauges have a scale. A trip average or range never implies a full bar.
        if (plain) return;
        if (style === 'sport') {
            const colors = [[78,192,251],[62,99,211],[243,54,74]];
            if (motorsport) colors.forEach((color,i) => {
                const rgb = tone(color);
                for (let y=0;y<4;y++) for (let dx=0;dx<4;dx++) {
                    const pos = ((6+y)*width+x+33+i*5+3-y+dx)*4;
                    rgba.set(rgb,pos);
                    rgba[pos+3] = 255;
                }
            });
            const graph = item[6] && item[6].graph;
            if (graph) {
                graph.forEach((v,i) => {
                    if (v === null) return;
                    const h = 1+Math.round(7*v);
                    for (let row=0;row<h;row++) for (let dx=0;dx<3;dx++) {
                        const at = ((37-row)*width+x+14+4*i+dx)*4;
                        rgba.set(!motorsport && !mStyle ? accent : i < 10 ? tone(colors[0]) : i < 20 ? tone([87,135,255]) : accent,at);
                        rgba[at+3] = 255;
                    }
                });
                return;
            }
        }
        const track = large ? 150 : 114;
        if (mStyle || (item[6] && item[6].pro)) {
            const count = large ? 24 : 19;
            const amount = Math.max(0,Math.min(1,level))*count;
            const dim = tone([60,75,94]);
            const bands = [[62,184,255],[83,129,255],[255,66,63]].map(tone);
            const start = large ? 26 : 16;
            const y = large ? 102 : 32;
            for (let i=0;i<count;i++) {
                const lit = style === 'sport' ? bands[i<count*0.45 ? 0 : i<count*0.75 ? 1 : 2] : accent;
                const fill = Math.max(0,Math.min(1,amount-i));
                const color = dim.map((v,j)=>Math.round(v+(lit[j]-v)*fill));
                for (let r=0;r<5;r++) for (let u=0;u<5;u++) {
                    point(start+i*6+u+Math.floor((4-r)/2),y+r,color);
                }
            }
            if (item[6] && Number.isFinite(item[6].peak)) {
                const peak = start+Math.round(Math.min(1,item[6].peak)*(count*6-1));
                for (let r=0;r<7;r++) point(peak,y-1+r,white);
            }
            return;
        }
        const end = Math.max(0, Math.min(1, level === undefined ? 1 : level)) * track;
        const rest = tone([56,75,90]);
        const y0 = large ? 103 : 33;
        const thick = minimal ? 2 : large ? 4 : 3;
        for (let i = 0; i < track; i++) {
            const fraction = Math.max(0, Math.min(1, end-i));
            const tip = (i === 0 || i === track-1);
            for (let y = 0; y < thick; y++) {
                const off = ((y0+y) * width + x + (large ? 25 : 17) + i) * 4;
                const coverage = tip && (y === 0 || y === thick-1) ? 0.38 : 1;
                for (let c = 0; c < 3; c++) {
                    const ink = rest[c] + (accent[c] - rest[c]) * fraction;
                    rgba[off+c] = Math.round(rgba[off+c] * (1-coverage) + ink * coverage);
                }
                rgba[off+3] = 255;
            }
        }
    }
    items.forEach((item, i) => drawCard(item, (width - step * items.length) / 2 + i * step));
    return rgba;
}

module.exports = { rows, draw, layout, width, height };
