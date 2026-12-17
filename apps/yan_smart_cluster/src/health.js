'use strict';

// No new subscriptions or diagnostic requests. Show only the current in-memory samples.
const fields = [
    ['oil','Масло','°C'], ['coolant','Антифриз','°C'], ['atf','АКПП','°C'],
    ['mode','Режим',''], ['boost','Наддув','бар'], ['power','Мощность','кВт'],
    ['torque','Момент','Нм'], ['night','Освещение',''], ['trip','Борткомпьютер',''],
    ['range','Запас хода','км']
];

function describe(page, data, now, version) {
    if (!page) return 'Проверка данных в P    ' + version;
    const [key, label, unit] = fields[page-1];
    const at = data.time[key];
    let info;
    if (!Number.isFinite(at) || at < 0 || now < at) info = 'нет сигнала';
    else if (now-at >= 2500) info = 'сигнал устарел';
    else if (key === 'atf' && data.atfPending) info = 'ждем изменения';
    else if (key === 'mode') info = !data.hasMode ? 'нет данных' : data.sport ? 'Sport' : 'обычный';
    else if (key === 'night') info = !data.hasLight ? 'нет данных' : data.night ? 'ночь' : 'день';
    else if (key === 'trip') {
        const sources = [];
        if (Number.isFinite(data.avg) || Number.isFinite(data.fuel)) sources.push('БК 1');
        if (Number.isFinite(data.avg2) || Number.isFinite(data.fuel2)) sources.push('БК 2');
        info = sources.join(' и ') || 'нет данных в км и л';
    } else if (Number.isFinite(data[key])) {
        const n = key === 'boost' ? data[key].toFixed(2) : Math.round(data[key]);
        info = n + ' ' + unit;
    } else info = 'нет данных';
    if (key === 'range' && Number.isFinite(at) && at >= 0 && now >= at && now-at < 2500) {
        info += Number.isFinite(data.tank) ? '    В баке '+data.tank+' л' : '    В баке нет данных';
    }
    return page + '/' + fields.length + '   ' + label + '    ' + info;
}

function next(page) { return (page + 1) % (fields.length + 1); }
module.exports = { describe, next };
