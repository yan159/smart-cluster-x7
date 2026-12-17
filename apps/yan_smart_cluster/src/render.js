'use strict';

const net = require('net');
const strip = require('./strip.js');

const SOCKET = '/dev/shm/cluster-render/render.sock';
const APP = 'yan_smart_cluster';

function inspect(text) {
    const lines = String(text).split('\n');
    if (!lines.some(l => /^target map: slot \S+ scene \S+ 1088x480: shown\b/.test(l))) {
        return 'Карта 1088x480 не показана';
    }
    let feeds = 0;
    for (const line of lines) {
        if (!/^layer /.test(line) || !/ on map,/.test(line)) continue;
        if (/^layer \d+ image of yan_smart_cluster on map, overlay z 0: shown$/.test(line)) continue;
        if (/^layer \d+ video of waze-on-cluster on map, content z -?\d+(, guide_hold 0)?(, yield 0)?: shown$/.test(line)) {
            feeds++;
        } else if (!/: hidden\b/.test(line)) {
            return 'Карта занята. Остановите маршрут';
        }
    }
    return feeds === 1 ? '' : 'Откройте Maps on Cluster';
}

function send(socket, type, body) {
    const header = Buffer.alloc(5);
    header.writeUInt32LE(body.length + 1, 0);
    header[4] = type.charCodeAt(0);
    socket.write(Buffer.concat([header, body]));
}

// One connection owns all cards in the current view. A closed connection removes them together.
function start(getRows, stop, shown, path) {
    const socket = net.createConnection(path || SOCKET);
    let closed = false, hello = false, pending = false;
    const active = new Map();
    let nextRef = 1;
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
        const reason = inspect(text);
        if (reason) return fail(reason);
        const items = getRows();
        if (closed || !items.length) return fail('Нет свежих данных');
        const boxes = strip.layout(items);
        const geometry = b => [b.x, b.y, b.w].join(',');
        for (const [ref, l] of active) {
            if (!boxes.some(b => geometry(b) === l.geometry)) {
                clearTimeout(l.ack);
                active.delete(ref);
                json({ op:'drop', ref });
            }
        }
        for (const box of boxes) {
            let l = Array.from(active.values()).find(v => v.geometry === geometry(box));
            if (!l) {
                const ref = nextRef++;
                l = { ref, geometry: geometry(box), confirmed:false };
                active.set(ref,l);
                json({ op:'layer', ref, target:'map', kind:'image', class:'overlay',
                    x:box.x, y:box.y, w:box.w, h:strip.height, iw:box.w, ih:strip.height,
                    fps:2, z:0, contend:0, exclusive:0, yield:1, guide_hold:1 });
                l.ack = setTimeout(() => fail('Нет подтверждения показа'),2000);
            }
            const key = JSON.stringify(box.items);
            if (key === l.previous) continue;
            const frame = Buffer.alloc(14);
            frame.writeUInt32LE(l.ref, 0);
            frame.writeUInt32LE(++sequence, 4);
            send(socket, 'F', Buffer.concat([frame,strip.draw(box.items, box.w)]));
            l.previous = key;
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
        } else if (ev.ev === 'target' && ev.target === 'map' && ev.state !== 'shown') {
            fail('Карта скрыта');
        } else if (ev.ev === 'layer' && active.has(ev.ref)) {
            const l = active.get(ev.ref);
            if (ev.state === 'shown') {
                clearTimeout(l.ack);
                l.confirmed = true;
                if (Array.from(active.values()).every(v => v.confirmed)) shown();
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
module.exports = { start, inspect };
