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

// One connection owns one short preview. Closing it removes only our layer.
function start(getRows, stop, shown, path) {
    const socket = net.createConnection(path || SOCKET);
    let closed = false, hello = false, pending = false, layer = false, confirmed = false;
    let ack;
    let chunk = Buffer.alloc(0), previous = '', sequence = 0, timeout, poll;
    function close() {
        if (closed) return;
        closed = true;
        clearTimeout(timeout);
        clearInterval(poll);
        clearTimeout(ack);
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
        const key = JSON.stringify(items);
        if (previous === key) return;
        if (!layer) {
            json({ op: 'layer', ref: 1, target: 'map', kind: 'image', class: 'overlay',
                x: (1088 - strip.width) / 2, y: 24, w: strip.width, h: strip.height,
                iw: strip.width, ih: strip.height, fps: 2, z: 0,
                contend: 0, exclusive: 0, yield: 1, guide_hold: 1 });
            layer = true;
            ack = setTimeout(() => fail('Нет подтверждения показа'), 2000);
        }
        const frame = Buffer.alloc(14);
        frame.writeUInt32LE(1, 0);
        frame.writeUInt32LE(++sequence, 4);
        send(socket, 'F', Buffer.concat([frame, strip.draw(items)]));
        previous = key;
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
        } else if (ev.ev === 'layer' && ev.ref === 1 && layer) {
            if (ev.state === 'shown') {
                clearTimeout(ack);
                confirmed = true;
                shown();
            } else if (confirmed || (ev.state !== 'waiting' && ev.state !== 'stalled')) {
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
