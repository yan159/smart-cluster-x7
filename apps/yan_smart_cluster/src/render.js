'use strict';

const net = require('net');
const strip = require('./strip.js');

const SOCKET = '/dev/shm/cluster-render/render.sock';
const APP = 'yan_smart_cluster';

// Accept only the documented ID7 map and our renderer. No generic stock takeover.
function replacementSlot(slot, target, active, ambient) {
    if (!slot || slot[1] !== '2' || Number(target[1]) !== 0x10004f0) return false;
    const rows = slot[2].split(', ');
    let stock = null, ours = null;
    for (const row of rows) {
        const m = /^(0x[0-9a-f]+) class 0 map ([013])$/.exec(row);
        if (!m) return false;
        const id = Number(m[1]);
        if (id === 0x1000300 && stock === null) stock = m[2];
        else if (id === 0x10004f0 && ours === null) ours = m[2];
        else if (id !== 0 || m[2] !== '0') return false;
    }
    if (!active) return /^idle(;|$)/.test(target[2]) && stock === '1' && (!ours || ours === '0');
    if (!ambient) return false;
    if (/^shown( \((us|ours)\))?(;|$)/.test(target[2])) return ours === '1' && stock !== '1';
    // The renderer can briefly report a waiting image behind the BMW map.
    return /^(acquiring(;|$)|parked \(stock\)( parked behind stock)?(;|$))/.test(target[2]) &&
        stock === '1' && ours !== '1';
}

function centered(mode) {
    return mode === 'center' || mode === 'replacement';
}

// Idle is a renderer state. The separate slot table tells us if BMW is using the display.
function scene(text, ownCenter, seenMap, parked, replace, replacing, pendingImages) {
    const lines = String(text).split('\n');
    const targets = lines.filter(l => l.startsWith('target map:'));
    const target = targets.length === 1 &&
        /^target map: slot 0x100 scene (0x[0-9a-f]+) 1088x480: (.+)$/.exec(targets[0]);
    const layers = lines.filter(l => /^layer .* on map,/.test(l));
    const video = l => /^layer \d+ video of waze-on-cluster on map, content z -?\d+(, guide_hold 0)?(, yield 0)?: shown$/.test(l);
    const feeds = layers.filter(video).length;
    const blocked = reason => ({ reason, seen:feeds > 0 });
    if (!target) return blocked('Карта 1088x480 не показана');
    // ID7 can report an idle renderer while the native BMW map occupies the slot.
    // Check this before accepting video or deciding to wait for a lost phone.
    const slots = lines.filter(l => l.startsWith('slot 0x100 '));
    const stockVisible = slots.some(l => / 0x0*1000300 class \d+ map [12]\b/i.test(l));
    const stockQueued = slots.some(l => / 0x0*1000300 class \d+ map 3\b/i.test(l));
    if (stockVisible && (feeds || !replace)) return blocked('Центр занят картой BMW');
    if (slots.length > 1 || slots.some(l => /^slot 0x100 status 0:/.test(l))) {
        return blocked('Область карты недоступна');
    }
    const shown = /^shown( \((us|ours)\))?(;|$)/.test(target[2]);
    let ambient = false, pendingVideo = false;
    for (const l of layers) {
        if (video(l) || /: hidden\b/.test(l)) continue;
        // Maps on Cluster can create its video before sending the first decoded frame.
        // Keep the ambient image behind that single pending feed until it is shown.
        if (replace && parked && !feeds && !pendingVideo &&
            /^layer \d+ video of waze-on-cluster on map, content z -?\d+(, guide_hold 0)?(, yield 0)?: (stalled|waiting)( - .*)?$/.test(l)) {
            pendingVideo = true;
            continue;
        }
        if (ownCenter && /^layer \d+ image of yan_smart_cluster on map, ambient z 0, guide_hold 0: (shown|waiting|stalled)\b/.test(l)) {
            ambient = true;
            continue;
        }
        if (feeds && /^layer \d+ image of yan_smart_cluster on map, overlay z 0: shown$/.test(l)) continue;
        // Status uses global layer ids, not client refs. Only tolerate our own
        // initial upload while a matching acknowledgement deadline is running.
        if (feeds===1 && pendingImages>0 &&
            /^layer \d+ image of yan_smart_cluster on map, overlay z 0: (waiting|stalled)( - .*)?$/.test(l)) {
            pendingImages--;
            continue;
        }
        return blocked('Карта занята. Ожидание');
    }
    if (lines.some(l => /^slot 0x111 .* map [12]\b/.test(l))) return blocked('Сообщение BMW');
    // ID7 can show a stock warning or turn box while the map feed remains active.
    // An empty guide hold from cluster-render is not a turn box. Check all other
    // entries, including a warning sharing the same slot with that hold.
    const guidance = lines.some(line => {
        if (!/^slot 0x10[35] /.test(line)) return false;
        const entries = line.replace(/^slot 0x10[35] status \d+: /,'').split(', ');
        return entries.some(row => / map [12]\b/.test(row) &&
            !(feeds === 1 && shown && /^0x0*10004f1 class 0 map 1$/i.test(row)));
    });
    if (guidance) return blocked('Подсказка BMW');
    if (feeds === 1 && shown) return { mode:'map', seen:true };
    if (feeds || (seenMap && !parked)) return blocked('Ожидание Maps on Cluster');
    const slot = slots.length === 1 && /^slot 0x100 status ([12]): (.+)$/.exec(slots[0]);
    if (stockVisible || stockQueued || replacing) {
        if (replace && parked && (!ownCenter || replacing) &&
            !lines.some(l => /^slot .* 0x0*1000(210|211|301|31[0-4]) class \d+ map [12]\b/i.test(l)) &&
            replacementSlot(slot,target,replacing,ambient)) return { mode:'replacement' };
        return blocked('Центр занят картой BMW');
    }
    if (!slot || !slot[2].split(', ').every(row => {
        const m = /^(0x[0-9a-f]+) class \d+ map ([0-3])$/.exec(row);
        return m && (m[2] === '0' || m[2] === '3' || (ownCenter && m[1] === target[1]));
    })) return blocked('Область карты недоступна');
    if (slot[1] === '1' && /^idle(;|$)/.test(target[2])) return { mode:'center' };
    if (ownCenter && ambient && (shown || /^acquiring\b/.test(target[2]))) return { mode:'center' };
    return blocked('Ожидание свободной области карты');
}

function inspect(text) {
    return scene(text, false, true).reason || '';
}

function send(socket, type, body) {
    const header = Buffer.alloc(5);
    header.writeUInt32LE(body.length + 1, 0);
    header[4] = type.charCodeAt(0);
    socket.write(Buffer.concat([header, body]));
}

// One connection owns all cards in the current view. A closed connection removes them together.
function start(getRows, stop, shown, path, session) {
    const socket = net.createConnection(path || SOCKET);
    let closed = false, hello = false, pending = false;
    const active = new Map();
    let nextRef = 1, mode = null, seenMap = !!(session && session.seen);
    let chunk = Buffer.alloc(0), sequence = 0, timeout, poll;
    function close() {
        if (closed) return;
        closed = true;
        clearTimeout(timeout);
        clearInterval(poll);
        active.forEach(l => clearTimeout(l.ack));
        active.clear();
        socket.destroy();
    }
    function fail(reason) {
        if (closed) return;
        close();
        stop(reason);
    }
    function arm() {
        clearTimeout(timeout);
        timeout = setTimeout(() => fail('Нет ответа cluster-render'), 1500);
    }
    function json(obj) {
        send(socket, 'J', Buffer.from(JSON.stringify(obj)));
    }
    function request() {
        if (closed || pending) return;
        pending = true;
        arm();
        json({ op: 'status' });
    }
    function refresh(text) {
        // A lost video is always cleared first. Reconsider the center on a fresh connection.
        const parked = mode !== 'map' && session && session.parked && session.parked();
        const replace = parked && session.replace && session.replace();
        const uploading = mode === 'map' ? Array.from(active.values()).filter(l => !l.confirmed).length : 0;
        const state = scene(text, centered(mode), seenMap, parked, replace, mode === 'replacement', uploading);
        if (state.seen && mode !== 'map') {
            seenMap = true;
            if (session) session.onMap();
        }
        if (state.reason) return fail(state.reason);
        mode = state.mode;
        const items = getRows(mode);
        if (closed || !items.length) return fail('Нет свежих данных');
        const boxes = strip.layout(items, centered(mode) ? 'center' : mode);
        // Queue changes together. Rendering an arc frame can take longer than
        // a display tick, so do not leave a dropped or empty layer on screen.
        socket.cork();
        try { update(boxes); } finally { socket.uncork(); }
    }
    function update(boxes) {
        const keyFor = b => [mode, b.iw || b.w, b.ih || b.h || strip.height,
            b.resizeKey || [b.x,b.y,b.w,b.h].join(',')].join(':');
        for (const [ref, l] of active) {
            if (!boxes.some(b => keyFor(b) === l.key)) {
                clearTimeout(l.ack);
                active.delete(ref);
                json({ op:'drop', ref });
            }
        }
        for (const box of boxes) {
            const key = keyFor(box);
            const rect = {x:box.x,y:box.y,w:box.w,h:box.h || strip.height};
            let l = Array.from(active.values()).find(v => v.key === key);
            if (!l) {
                const ref = nextRef++;
                l = { ref, key, rect, confirmed:false, fade:centered(mode) ? 2 : 0 };
                active.set(ref,l);
                json({ op:'layer', ref, target:'map', kind:'image', class:centered(mode) ? 'ambient' : 'overlay',
                    x:box.x, y:box.y, w:box.w, h:box.h || strip.height, iw:box.iw || box.w, ih:box.ih || box.h || strip.height,
                    fps:2, z:0, contend:mode === 'replacement' ? 1 : 0, exclusive:0, yield:1,
                    guide_hold:centered(mode) ? 0 : 1 });
                l.ack = setTimeout(() => fail('Нет подтверждения показа'),centered(mode) ? 4500 : 2000);
            } else if (box.resizeKey && Object.keys(rect).some(k => rect[k] !== l.rect[k])) {
                // The source bitmap stays 234x304 for all three arc sizes.
                json(Object.assign({op:'set', ref:l.ref},rect));
                l.rect = rect;
            }
            const fade = l.fade;
            if (fade) l.fade--;
            // Size and slot only affect placement. The arc texture depends
            // on measurements, night mode, peaks and the selected opacity.
            const content = fade + JSON.stringify(box.resizeKey === 'arcs' ?
                box.items.map(i => [i[0],i[1],i[2],i[4],i[6] && i[6].peak,i[7].opacity]) : box.items);
            if (content === l.previous) continue;
            const frame = Buffer.alloc(14);
            frame.writeUInt32LE(l.ref, 0);
            frame.writeUInt32LE(++sequence, 4);
            const pixels = strip.draw(box.items,box.iw || box.w,box.ih || box.h);
            if (fade) for (let i=3;i<pixels.length;i+=4) pixels[i] = Math.round(pixels[i]*(1-fade*0.24));
            send(socket, 'F', Buffer.concat([frame,pixels]));
            l.previous = content;
        }
    }
    function event(ev) {
        if (ev.ev === 'hello') {
            if (hello || ev.proto !== 1 || ev.backend !== 'id7' ||
                String(ev.targets).split(',').indexOf('map:1088x480') < 0) {
                return fail('Нужна карта ID7 1088x480');
            }
            hello = true;
            request();
            poll = setInterval(request, 500);
        } else if (ev.ev === 'status' && hello && pending) {
            pending = false;
            clearTimeout(timeout);
            refresh(ev.text);
        } else if (ev.ev === 'target' && ev.target === 'map') {
            if (ev.state === 'parked' && mode === 'replacement' &&
                (ev.holder === 'stock' || ev.holder === 'none') &&
                Array.from(active.values()).every(l => !l.confirmed) && session.replace()) return;
            if (ev.holder === 'stock') return fail('Центр занят BMW');
            if (ev.holder && !['us','none','ours'].includes(ev.holder)) return fail('Карта занята');
            if (ev.state === 'idle' && !mode) return;
            if (ev.state === 'acquiring' && mode !== 'map') return;
            if (ev.state !== 'shown') fail('Карта скрыта');
        } else if (ev.ev === 'layer' && active.has(ev.ref)) {
            const l = active.get(ev.ref);
            if (ev.state === 'shown') {
                clearTimeout(l.ack);
                l.confirmed = true;
                if (Array.from(active.values()).every(v => v.confirmed)) shown(mode);
            } else if (l.confirmed || (ev.state !== 'waiting' && ev.state !== 'stalled')) {
                fail('Показ прерван');
            }
        } else if (ev.ev === 'error' || ev.ev === 'quarantine' ||
            (ev.ev === 'host' && ev.target === 'map' && ev.into)) {
            fail('Слой карты недоступен');
        }
    }
    arm();
    socket.on('connect', () => json({ op: 'hello', proto: 1, app: APP }));
    socket.on('data', bytes => {
        try {
            chunk = Buffer.concat([chunk, bytes]);
            while (!closed && chunk.length >= 4) {
                const size = chunk.readUInt32LE(0);
                if (size < 2 || size > 256 * 1024) return fail('Неверный размер ответа');
                if (chunk.length < 4 + size) break;
                if (chunk[4] !== 74) return fail('Неверный тип ответа');
                const ev = JSON.parse(chunk.toString('utf8', 5, 4 + size));
                chunk = chunk.slice(4 + size);
                event(ev);
            }
        } catch (_) {
            fail('Ошибка протокола карты');
        }
    });
    socket.on('error', () => fail('Проверьте cluster-render'));
    socket.on('close', () => fail('Связь с картой потеряна'));
    return close;
}
module.exports = { start, inspect, scene };
