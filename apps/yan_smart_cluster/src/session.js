'use strict';

const signals = require('./signals.js');
const render = require('./render.js');
const profile = require('./profile.js');
const Model = require('./model.js');

const labels = { oil: 'Масло двигателя', coolant: 'Антифриз', atf: 'Масло АКПП' };
const on = flag => flag ? 'Вкл' : 'Выкл';

class Session {
    constructor(builders, display, service) {
        this.builders = builders;
        this.display = display;
        this.service = service || { watch: signals.watch, start: render.start, now: signals.clock,
            store: profile.storage(process.cwd()) };
        this.store = this.service.store;
        this.p = this.store ? this.store.load() : profile.normalize();
        this.saved = 'Профиль X7';
        this.stopWatch = null;
        this.stopLayer = null;
        this.values = new signals.Readings();
        this.model = new Model();
        this.note = '';
        this.retryAt = 0;
        this.generation = 0;
        this.drive = false;
    }

    resume() {
        if (this.p.auto && this.p.resume && !this.stopWatch) this.enable();
    }

    background() {
        return !!(this.stopWatch && this.p.auto && this.drive);
    }

    leave() {
        if (this.kind === 'preview') this.stop('');
        if (!this.background()) this.disable();
        else this.check();
    }

    enable() {
        if (this.stopWatch) return;
        this.note = '';
        this.retryAt = 0;
        this.values = new signals.Readings();
        this.model = new Model();
        this.stopWatch = this.service.watch(this.builders, (field, value, time) => {
            this.values.receive(field, value, time);
            // Gear and speed immediately revoke permission. Coalesce other fast notifications.
            if (['statusGearboxDrive','DataPowerTrain2','statusCarSpeed2','statusEngineTemperature',
                'basicDataSet','statusFESVehicleDynamicSwitchHMI'].includes(field)) {
                this.check(true);
            }
        });
        this.interval = setInterval(() => this.check(), 200);
        this.check();
    }

    stop(note) {
        this.generation++;
        const close = this.stopLayer;
        this.stopLayer = null;
        this.kind = null;
        this.note = note;
        this.shown = false;
        clearTimeout(this.deadline);
        if (close) close();
    }

    disable() {
        this.stop('');
        this.drive = false;
        this.wasDriving = false;
        clearInterval(this.interval);
        if (this.stopWatch) this.stopWatch();
        this.stopWatch = null;
        this.values = new signals.Readings();
        this.check();
    }

    reason(data) {
        if (!this.stopWatch) return 'Сначала включите Smart Cluster';
        if (!data.ready) return 'Нужны P и скорость 0 км/ч';
        if (!this.model.temperatures(data, this.p, true).length) return 'Нет выбранных свежих температур';
        return '';
    }

    save() {
        this.saved = !this.store || this.store.save(this.p) ? 'Настройки сохранены' : 'Ошибка сохранения. До выхода';
    }

    press(name) {
        if (name === 'master') {
            this.p.resume = !this.stopWatch && this.p.auto;
            this.save();
            return this.stopWatch ? this.disable() : this.enable();
        }
        const now = this.service.now(), data = this.values.read(now);
        if (name === 'preview' && this.kind === 'preview') {
            this.stop('Тест остановлен');
        } else if (!this.stopWatch || !data.ready) {
            this.note = this.stopWatch ? 'Настройки доступны только в P при 0 км/ч' : 'Сначала включите Smart Cluster';
        } else if (name === 'preview') {
            const reason = this.reason(data);
            if (reason) this.note = reason;
            else {
                this.stop('');
                this.start('preview', now);
            }
        } else if (name === 'drive') {
            if (!this.p.auto) this.note = 'Сначала включите автоматический показ';
            else {
                this.drive = !this.drive;
                this.note = '';
            }
        } else if (name === 'reset' || Object.prototype.hasOwnProperty.call(this.p, name)) {
            this.stop('');
            if (name === 'reset') {
                this.p = profile.normalize();
                this.model = new Model();
            } else profile.next(this.p, name);
            if (!this.p.auto) this.drive = false;
            this.p.resume = this.p.auto;
            this.retryAt = 0;
            this.save();
        }
        this.check();
    }

    items(now, data) {
        if (!this.stopWatch) return [];
        if (this.kind === 'preview') {
            return now >= this.until || !data.ready ? [] : this.model.temperatures(data, this.p, true);
        }
        return this.p.auto ? this.model.auto(data, this.p, this.drive) : [];
    }

    start(kind, now) {
        const token = ++this.generation;
        this.kind = kind;
        this.until = now + 30000;
        this.note = 'Проверка карты';
        const fail = msg => {
            if (this.generation !== token) return;
            this.stop(msg);
            this.model.since = this.service.now();
            this.retryAt = this.model.since + 4000;
        };
        try {
            this.stopLayer = this.service.start(() => {
                if (this.generation !== token) return [];
                const t = this.service.now();
                return this.items(t, this.values.read(t));
            }, fail, () => { if (this.generation === token) this.shown = true; });
            if (kind === 'preview') this.deadline = setTimeout(() => {
                if (this.generation === token) {
                    this.stop('Тест завершен');
                    this.check();
                }
            }, 30000);
        } catch (_) { fail('Нет связи с картой'); }
    }

    check(deferPaint) {
        const now = this.service.now(), data = this.values.read(now);
        this.model.update(data, this.p);
        if (this.drive && data.gear === 'D') this.wasDriving = true;
        if (this.wasDriving && data.ready) {
            this.drive = false;
            this.wasDriving = false;
        }
        if (this.kind === 'preview' && (now >= this.until || this.reason(data))) {
            this.stop(now >= this.until ? 'Тест завершен' : this.reason(data));
        }
        if (this.kind !== 'preview') {
            const items = this.items(now, data);
            if (this.stopLayer && !items.length) this.stop('');
            if (!this.stopLayer && items.length && now >= this.retryAt) this.start('auto', now);
        }
        if (this.lastPaint !== undefined && now - this.lastPaint < 180 && deferPaint) return;
        this.lastPaint = now;
        const speed = data.kmh === null ? '?' : data.kmh === 0 ? '0' : '>0';
        let status = this.note || (this.stopWatch ? this.reason(data) || 'Можно запустить тест' : 'Виджеты выключены');
        if (this.stopWatch && this.p.auto && !this.note && (data.ready || this.drive && data.gear === 'D')) {
            status = data.kmh === null ? 'Нет сигнала скорости' : 'Авто. Карта без виджетов';
        }
        if (data.ready && this.note === 'Настройки доступны только в P при 0 км/ч') this.note = '';
        const first = this.items(now,data)[0];
        const scene = first && ({sport:'Sport',city:'Город',highway:'Трасса'})[first[3]] || 'Прогрев';
        if (this.shown) status = this.kind === 'preview' ?
            'Тест. Осталось ' + Math.ceil((this.until - now) / 1000) + ' с' : 'Авто. ' + scene;
        const view = {
            master: this.stopWatch ? 'Выключить Smart Cluster' : 'Включить Smart Cluster',
            status,
            park: this.stopWatch ? 'Селектор ' + data.gear + '     Скорость ' + speed + ' км/ч' : 'Настройки доступны на стоянке',
            preview: this.kind === 'preview' ? 'Остановить тест' : 'Показать на карте на 30 с',
            auto: 'Автоматический показ    ' + on(this.p.auto),
            drive: 'Показ в D на эту поездку    ' + on(this.drive),
            layout: 'Расположение    ' + ({top: 'Сверху',left: 'Слева',corners: 'По углам'})[this.p.layout],
            warmup: 'Прогрев    ' + on(this.p.warmup),
            sport: 'Sport    ' + on(this.p.sport) + (data.sport ? '   Активен' : ''),
            units: 'Мощность    ' + (this.p.units === 'PS' ? 'л.с.' : 'кВт'),
            night: 'Затемнение ночью    ' + on(this.p.night),
            base: 'Обычный вид    ' + ({map:'Карта',city:'Город',highway:'Трасса'})[this.p.base],
            city: 'Город    ' + on(this.p.city),
            highway: 'Трасса    ' + on(this.p.highway),
            switching: 'Автопереход на трассу    ' + on(this.p.switching),
            saved: this.saved,
            reset: 'Вернуть исходные настройки'
        };
        for (const k of Object.keys(labels)) {
            const value = Number.isInteger(data[k]) ? data[k] + ' °C' : 'нет данных';
            view[k] = labels[k] + '    ' + (!this.p[k] ? 'Выкл' : this.stopWatch ? value : 'Вкл');
            view[k+'Limit'] = labels[k] + '    скрыть выше ' + this.p[k+'Limit'] + ' °C';
        }
        const trip = {avg:['Средняя БК 1',' км/ч'],fuel:['Расход БК 1',' л/100 км'],range:['Запас хода',' км']};
        for (const k of Object.keys(trip)) {
            const value = Number.isFinite(data[k]) ? data[k]+trip[k][1] : 'нет данных';
            view[k] = trip[k][0]+'    '+(!this.p[k] ? 'Выкл' : this.stopWatch ? value : 'Вкл');
        }
        const metrics = this.model.sport(data,this.p);
        const titles = {boost:'Наддув', power:'Мощность', torque:'Момент'};
        for (const k of Object.keys(titles)) {
            const cell = metrics.find(row => row[0] === k.toUpperCase());
            view[k] = titles[k] + '    ' + (!this.p[k] ? 'Выкл' : cell ? cell[1] : this.stopWatch ? 'нет данных' : 'Вкл');
        }
        this.display(view);
    }
}

module.exports = Session;
