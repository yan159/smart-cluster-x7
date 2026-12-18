'use strict';

const fs = require('fs');
const path = require('path');
const Trip = require('./trip.js');

function clean(row) {
    if (!row || !(row.km > 0 && row.km < 100000) || !Number.isFinite(row.km) ||
        !Number.isSafeInteger(row.elapsed) || row.elapsed <= 0 || row.elapsed > 31536000000) return null;
    const peaks = {};
    for (const key of ['oil','power','torque','boost']) {
        const n = (row.peaks || {})[key];
        if (Number.isFinite(n) && n >= (key === 'oil' ? -48 : 0) && n <= 2000) peaks[key] = n;
    }
    const warm = Number.isSafeInteger(row.warm) && row.warm > 0 && row.warm < 86400000 ? row.warm : null;
    const result={km:row.km,elapsed:row.elapsed,partial:!!row.partial,peaks,warm};
    if (Number.isFinite(row.stopNetMl) && Math.abs(row.stopNetMl)<=1e9) result.stopNetMl=row.stopNetMl;
    return result;
}

function storage(dir) {
    const file = path.join(dir,'x7-trips.json');
    return {
        read() {
            try {
                if (fs.statSync(file).size > 32768) return [];
                const rows = JSON.parse(fs.readFileSync(file,'utf8'));
                return Array.isArray(rows) ? rows.slice(0,10).map(clean).filter(Boolean) : [];
            } catch (_) { return []; }
        },
        save(rows) {
            try {
                fs.writeFileSync(file+'.tmp',JSON.stringify(rows.slice(0,10).map(clean).filter(Boolean)),{mode:0o600});
                fs.renameSync(file+'.tmp',file);
                return true;
            } catch (_) { return false; }
        }
    };
}

function card(row,units) {
    const item = Object.assign(new Trip(),row,{parked:true});
    const oil = Number.isFinite(item.peaks.oil) ? item.peaks.oil+' °C' : 'нет данных';
    const warm = item.warm ? Math.ceil(item.warm/60000)+' мин' : 'нет данных';
    return { line:item.summary(), peaks:'Пики    '+item.peakLabel(units), detail:'Макс. масло    '+oil+'     Прогрев    '+warm };
}

module.exports = {clean,storage,card};
