'use strict';

const appearance = require('./appearance.js');
const fs = require('fs');
const path = require('path');

const limits = { oil: 80, coolant: 85, atf: 60 };
const defaults = { parkReport:true, fuelBar:false, stopTimer:false, keepTrips:false, replaceMap: false, city: false, highway: false, switching: false, avg: true, fuel: true, range: true, tank: false,
    enabled: false, sport: true, graph: true, endurance:true, boost: true, power: true, torque: true, night: true, oil: true, coolant: true, atf: true };
const choices = {
    restartMl:[1,1.1,1.2,1.3,1.4,1.5,1.6,1.7,1.8,1.9,2,0.5,0.6,0.7,0.8,0.9],
    barStyle:['classic','performance','line','wings'],
    barPosition:['bottom','top','left','right'], barCounter:['bc1','bc2','off'],
    sportView:['standard','pro','dynamics'], dieselView:['engine','turbo','fuel'],
    cityCounter: ['bc1','bc2'], highwayFuel: ['off','bc1','bc2'],
    speedSource: ['bc','drive'], temperatures: ['always','warmup','off'], rest:['off','120','90','60'], base: ['map','city','highway','travel','diesel'], units: ['kW','PS'], layout: ['top','left','corners'] };

function normalize(input) {
    const p = Object.assign({}, defaults);
    const source = input || {};
    for (const key of Object.keys(defaults)) {
        if (typeof source[key] === 'boolean') p[key] = source[key];
    }
    for (const key of Object.keys(limits)) {
        const value = source[key+'Limit'];
        p[key+'Limit'] = Number.isInteger(value) && value >= 30 && value <= 120 && value % 5 === 0
            ? value : limits[key];
    }
    for (const key of Object.keys(choices)) {
        p[key] = choices[key].includes(source[key]) ? source[key] : choices[key][0];
    }
    p.dpfMark = Number.isInteger(source.dpfMark) && source.dpfMark > 0 && source.dpfMark < 16777215
        ? source.dpfMark : null;
    p.comfortLook = appearance.normalize(source.comfortLook,false);
    p.sportLook = appearance.normalize(source.sportLook,true);
    // Older releases persisted the master only when automatic display was selected.
    if (source.enabled === undefined) p.enabled = source.auto === true && source.resume === true;
    if (source.temperatures === undefined && source.warmup === false) p.temperatures = 'off';
    return p;
}

function next(p, key) {
    if (typeof p[key] === 'boolean') p[key] = !p[key];
    else if (choices[key]) {
        const opts = choices[key];
        p[key] = opts[(opts.indexOf(p[key])+1) % opts.length];
    } else if (key.endsWith('Limit') && Number.isInteger(p[key])) {
        p[key] = p[key] >= 120 ? 30 : p[key]+5;
    }
}

// Only a confirmed manual DPF bookmark stores one odometer reading with the profile.
function storage(folder) {
    const file = path.join(folder, 'x7-profile.json');
    return {
        load() {
            try { return normalize(JSON.parse(fs.readFileSync(file, 'utf8'))); }
            catch (_) { return normalize(); }
        },
        save(p) {
            try {
                fs.writeFileSync(file+'.tmp', JSON.stringify(normalize(p)), { mode: 0o600 });
                fs.renameSync(file+'.tmp', file);
                return true;
            } catch (_) {
                // Never leave an old ON profile when disabling if it can be removed.
                if (!p.enabled) {
                    try { fs.unlinkSync(file); } catch (_) { /* report the write error */ }
                }
                return false;
            }
        }
    };
}

module.exports = { limits, normalize, next, storage };
