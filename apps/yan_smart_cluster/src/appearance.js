'use strict';

const fields = {
    OIL:'Масло', H2O:'Антифриз', ATF:'АКПП', BOOST:'Наддув', POWER:'Мощность', TORQUE:'Момент',
    SPEED:'Средняя скорость', FUEL:'Расход', RANGE:'Запас хода', TANK:'В баке', DIST:'Расстояние',
    RPM:'Обороты', GEAR:'Передача', LONG:'Продольное ускорение',
    TIME:'Время в D', ENDURANCE:'Время по топливу'
};
const groups = [['OIL','H2O','ATF'],['BOOST','POWER','TORQUE','LONG','RPM','GEAR'],['SPEED','FUEL','RANGE','TANK'],['DIST','TIME','ENDURANCE']];
const controls = ['editLook','theme','size','opacity','widget','position','resetLook'];
const widgetKeys = Object.keys(fields);
const slots = ['Авто','Вверху слева','Вверху по центру','Вверху справа','Внизу слева','Внизу справа','Слева'];
const sizes = [148,172,124];
const themes = ['Classic','BMW M','Minimal','M Sport','M Performance'];
const opacity = [100,80,60];

function normalize(input, sport) {
    const src = input || {};
    const positions = {};
    for (const group of groups) {
        const used = new Set();
        for (const key of group) {
            const n = (src.positions || {})[key];
            if (Number.isInteger(n) && n > 0 && n < slots.length && !used.has(n)) {
                positions[key] = n;
                used.add(n);
            }
        }
    }
    return { theme:themes.includes(src.theme) ? src.theme : themes[sport ? 1 : 0],
        size:sizes.includes(src.size) ? src.size : sizes[0],
        opacity:opacity.includes(src.opacity) ? src.opacity : 100, positions };
}

function cycle(list,value) { return list[(list.indexOf(value)+1)%list.length]; }

class Editor {
    constructor() {
        this.profile = 'comfortLook';
        this.widget = 'OIL';
    }

    fixed(p) {
        return p[this.profile].theme==='M Performance' && (groups[0].includes(this.widget) ||
            (this.profile==='sportLook' && p.sportView!=='dynamics' && ['POWER','TORQUE','BOOST','LONG'].includes(this.widget)));
    }

    press(p,name) {
        const skin = p[this.profile];
        if (name === 'editLook') {
            this.profile = this.profile === 'comfortLook' ? 'sportLook' : 'comfortLook';
            this.widget = this.profile === 'sportLook' ? 'BOOST' : 'OIL';
        } else if (name === 'widget') this.widget = cycle(widgetKeys,this.widget);
        else if (name === 'resetLook') p[this.profile] = normalize(null,this.profile === 'sportLook');
        else if (name === 'position') {
            if (this.fixed(p)) return;
            const pos = skin.positions;
            const old = pos[this.widget] || 0;
            const next = (old+1)%slots.length;
            const group = groups.find(g=>g.includes(this.widget));
            const other = group.find(k=>pos[k] === next);
            if (other) {
                if (old) pos[other] = old;
                else delete pos[other];
            }
            if (next) pos[this.widget] = next;
            else delete pos[this.widget];
        } else skin[name] = cycle({theme:themes,size:sizes,opacity}[name],skin[name]);
    }

    labels(p) {
        const skin = p[this.profile];
        const name = this.profile === 'sportLook' ? 'Sport' : 'Comfort';
        return {editLook:'Настроить профиль    '+name, theme:'Стиль    '+skin.theme,
            size:'Размер на карте    '+({124:'Компактный',148:'Обычный',172:'Крупный'})[skin.size],
            opacity:'Плотность фона    '+skin.opacity+' %', widget:'Карточка    '+fields[this.widget],
            position:this.fixed(p) ? 'Положение дуг    Слева' : 'Положение    '+slots[skin.positions[this.widget] || 0], resetLook:'Сбросить оформление    '+name};
    }
}

function decorate(items,p,sport) {
    const skin = sport ? p.sportLook : p.comfortLook;
    for (const item of items) {
        const arcs=item[3]==='warm' || item[3]==='done' || (item[3]==='sport' && p.sportView!=='dynamics');
        const theme=skin.theme==='M Performance' && !arcs ? 'M Sport' : skin.theme;
        item[7]={theme,size:skin.size,opacity:skin.opacity,slot:skin.positions[item[0]] || 0};
    }
    return items;
}

module.exports = {Editor,controls,normalize,decorate};
