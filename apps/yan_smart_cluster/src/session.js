'use strict';

const signals = require('./signals.js');
const render = require('./render.js');
const profile = require('./profile.js');
const Model = require('./model.js');
const health = require('./health.js');
const version = '1.3.0';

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
        this.watchId = 0;
        this.mapSeen = false;
        this.summaryOpen = false;
        this.healthPage = 0;
    }

    resume() {
        if (this.p.enabled) this.enable();
    }

    enable() {
        if (this.stopWatch) return;
        this.note = '';
        this.retryAt = 0;
        this.values = new signals.Readings();
        this.model = new Model();
        this.p.enabled = true;
        const id = ++this.watchId;
        this.stopWatch = this.service.watch(this.builders, (field, value, time) => {
            if (id !== this.watchId) return;
            this.values.receive(field, value, time);
            // Gear and speed immediately revoke permission. Coalesce other fast notifications.
            if (['statusGearboxDrive','DataPowerTrain2','statusCarSpeed2','statusEngineTemperature',
                'basicDataSet','statusFESVehicleDynamicSwitchHMI','statusActualValueTorque2',
                'statusEngineSpeed2','statusSwitchDriveDynamicSport2'].includes(field)) {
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
        this.note = note;
        this.shown = false;
        this.requested = null;
        if (close) close();
    }

    disable(reason) {
        this.stop(reason || '');
        this.watchId++;
        clearInterval(this.interval);
        if (this.stopWatch) this.stopWatch();
        this.stopWatch = null;
        this.model = new Model();
        this.summaryOpen = false;
        this.healthPage = 0;
        this.values = new signals.Readings();
        this.check();
    }

    save() {
        this.saveFailed = !!(this.store && !this.store.save(this.p));
        this.saved = this.saveFailed ? 'Ошибка записи профиля' : 'Настройки сохранены';
    }

    press(name) {
        if (name === 'master') {
            this.p.enabled = !this.stopWatch;
            this.save();
            return this.p.enabled ? this.enable() : this.disable();
        }
        const data = this.values.read(this.service.now());
        if (!this.stopWatch || !data.ready || name === 'enabled') {
            return;
        } else if (name === 'health') {
            this.healthPage = health.next(this.healthPage);
        } else if (name === 'summary') {
            this.summaryOpen = !this.summaryOpen;
        } else if (name === 'reset' || Object.prototype.hasOwnProperty.call(this.p, name)) {
            this.stop('');
            if (name === 'reset') {
                this.p = profile.normalize({enabled:true});
                this.model = new Model();
            } else {
                profile.next(this.p, name);
                // Set the preferred handoff layout once. Later manual choices still apply.
                if (name === 'replaceMap' && this.p.replaceMap) this.p.layout = 'corners';
            }
            this.retryAt = 0;
            this.save();
        }
        this.check();
    }

    items(data, mode) {
        if (!this.stopWatch) return [];
        if (mode === 'replacement' || (mode === 'center' && this.p.replaceMap)) {
            if (!this.p.replaceMap || !data.ready) return [];
            // "Always" applies to the video overlay, never extend a BMW map replacement.
            return this.model.temperatures(data, this.p, false);
        }
        if (mode !== 'center') {
            const rows = this.model.auto(data, this.p);
            if (mode === 'map' && (data.ready || (data.gear === 'D' && Number.isFinite(data.kmh))) &&
                this.shown === 'map' && this.model.notice(this.service.now(),this.p) &&
                (!rows.length || rows[0][3] === 'done')) {
                return [['WARM','',1,'done',this.p.night && data.night,'top']];
            }
            return rows;
        }
        if (!data.ready && (this.mapSeen || data.gear !== 'D' || !Number.isFinite(data.kmh))) return [];
        return this.model.temperatures(data, this.p, this.p.temperatures === 'always');
    }

    start() {
        const token = ++this.generation;
        let videoHere = false;
        this.note = 'Проверка карты';
        const fail = msg => {
            if (this.generation !== token) return;
            this.stop(msg);
            this.model.since = this.service.now();
            this.retryAt = this.model.since + 4000;
        };
        try {
            this.stopLayer = this.service.start(mode => {
                if (this.generation !== token || (videoHere && (mode === 'center' || mode === 'replacement'))) return [];
                this.requested = mode;
                const t = this.service.now();
                return this.items(this.values.read(t), mode);
            }, fail, mode => {
                if (this.generation === token) this.shown = mode || 'map';
            }, undefined, {
                seen:this.mapSeen,
                replace:() => this.generation === token && !videoHere && this.p.replaceMap &&
                    this.items(this.values.read(this.service.now()), 'replacement').length > 0,
                parked:() => this.generation === token && this.values.read(this.service.now()).ready,
                onMap:() => {
                    if (this.generation !== token) return;
                    videoHere = true;
                    this.mapSeen = true;
                    this.shown = false;
                }
            });
        } catch (_) { fail('Нет связи с картой'); }
    }

    sportLabel(data, metrics) {
        const title = 'Sport    ' + on(this.p.sport);
        if (!this.stopWatch || !this.p.sport) return title;
        if (!data.hasMode) return title + '    Нет сигнала режима';
        if (!data.sport) return title + '    Спортивный режим не выбран';
        if (this.model.temperatures(data,this.p,false).length) return title + '    Активен, идет прогрев';
        if (data.gear !== 'D') return title + '    Активен, показ только в D';
        if (!this.p.torque && !this.p.boost && !this.p.power) return title + '    Показатели выключены';
        if (!metrics.length) return title + '    Нет свежих показателей';
        return title + '    Активен';
    }

    check(deferPaint) {
        const now = this.service.now(), data = this.values.read(now);
        this.model.update(data, this.p);
        if (!data.ready) {
            this.summaryOpen = false;
            this.healthPage = 0;
        }
        const items = this.items(data, this.requested || this.shown);
        if (this.stopLayer && !items.length) this.stop('');
        if (!this.stopLayer && items.length && now >= this.retryAt) this.start();
        if (this.lastPaint !== undefined && now - this.lastPaint < 180 && deferPaint) return;
        this.lastPaint = now;
        const speed = data.kmh === null ? '?' : data.kmh === 0 ? '0' : '>0';
        const first = items[0];
        let status = this.note || 'Виджеты выключены';
        if (this.stopWatch) {
            if (data.gear === '?' || data.kmh === null) status = 'Ожидание данных автомобиля';
            else if (!data.ready && data.gear !== 'D') status = 'Показ при стоянке в P или в D';
            else if (!first) status = (now < this.retryAt && this.note) || 'Включено. Нет активных показателей';
            else if (this.shown) {
                const scene = ({sport:'Sport',city:'Город',highway:'Трасса',travel:'Путешествие'})[first[3]] || 'Температуры';
                status = this.shown === 'replacement' ? 'Прогрев вместо карты BMW в P' :
                    this.shown === 'center' ? 'По центру    Температуры' : 'На карте    ' + scene;
            } else status = this.note || 'Ожидание карты';
        }
        if (this.saveFailed) status = 'Не удалось сохранить настройки';
        const city = this.model.counter(data,this.p.cityCounter);
        const highway = this.model.counter(data,this.p.highwayFuel);
        const view = {
            master: this.stopWatch ? 'Выключить Smart Cluster' : 'Включить Smart Cluster',
            status,
            park: this.stopWatch ? 'Селектор ' + data.gear + '     Скорость ' + speed + ' км/ч' : 'Для запуска нажмите первую строку',
            replaceMap: 'Заменять карту BMW при прогреве    ' + on(this.p.replaceMap),
            warmInfo: this.model.progress(now,this.p) || 'Оценка прогрева    нет прогноза',
            health: health.describe(this.healthPage,data,now,version),
            summary: this.summaryOpen ? this.model.trip.summary() : 'Сводка поездки в D' +
                (data.ready ? '' : '    доступна в P'),
            cityCounter: 'Счетчик города    ' + city.name,
            highwayFuel: 'Расход на трассе    ' + highway.name + (this.stopWatch && this.p.highwayFuel !== 'off'
                ? Number.isFinite(highway.fuel) ? '    '+highway.fuel.toFixed(1)+' л/100 км' : '    нет данных' : ''),
            speedSource: 'Средняя скорость    ' + (this.p.speedSource === 'drive' ? 'За поездку в D' : city.name),
            layout: 'Расположение    ' + ({top: 'Сверху',left: 'Слева',corners: 'По углам'})[this.p.layout],
            temperatures: 'Температуры    ' + ({always:'Всегда',warmup:'До прогрева',off:'Выкл'})[this.p.temperatures],
            graph: 'График мощности за 30 с    ' + on(this.p.graph),
            peaks: 'Пики в D    ' + (data.ready ? this.model.trip.peakLabel(this.p.units) : 'доступны в P'),
            units: 'Мощность    ' + (this.p.units === 'PS' ? 'л.с.' : 'кВт'),
            night: 'Затемнение ночью    ' + on(this.p.night),
            base: 'Обычный вид    ' + ({map:'Карта',city:'Город',highway:'Трасса',travel:'Путешествие'})[this.p.base],
            endurance: 'Время по запасу хода    ' + on(this.p.endurance),
            rest: 'Напомнить об отдыхе    ' + (this.p.rest === 'off' ? 'Выкл' : this.p.rest+' мин'),
            driving: 'В движении с перерыва    ' + this.model.trip.duration(this.model.trip.moving),
            city: 'Город    ' + on(this.p.city),
            highway: 'Трасса    ' + on(this.p.highway),
            switching: 'Автопереход на трассу    ' + on(this.p.switching),
            saved: this.saved,
            reset: 'Вернуть исходные настройки'
        };
        for (const k of Object.keys(labels)) {
            const value = Number.isInteger(data[k]) ? data[k] + ' °C' :
                k === 'atf' && data.atfPending ? 'ждем изменения' : 'нет данных';
            view[k] = labels[k] + '    ' + (!this.p[k] ? 'Выкл' : this.stopWatch ? value : 'Вкл');
            view[k+'Limit'] = labels[k] + '    порог ' + this.p[k+'Limit'] + ' °C';
        }
        const trip = {avg:['Средняя '+city.name,' км/ч',city.avg],fuel:['Расход '+city.name,' л/100 км',city.fuel],
            range:['Запас хода',' км',data.range]};
        for (const k of Object.keys(trip)) {
            const value = Number.isFinite(trip[k][2]) ? trip[k][2]+trip[k][1] : 'нет данных';
            view[k] = trip[k][0]+'    '+(!this.p[k] ? 'Выкл' : this.stopWatch ? value : 'Вкл');
        }
        if (this.p.speedSource === 'drive') {
            const trip = this.model.trip;
            const avg = trip.average();
            view.avg = 'Средняя в D    ' + (!this.p.avg ? 'Выкл' : !this.stopWatch ? 'Вкл' :
                trip.partial ? 'неполные данные' : avg === null ? 'нет данных' : avg+' км/ч');
        }
        const metrics = this.model.sport(data,this.p);
        view.sport = this.sportLabel(data,metrics);
        const titles = {boost:'Наддув', power:'Мощность', torque:'Момент'};
        for (const k of Object.keys(titles)) {
            const cell = metrics.find(row => row[0] === k.toUpperCase());
            view[k] = titles[k] + '    ' + (!this.p[k] ? 'Выкл' : cell ? cell[1] : this.stopWatch ? 'нет данных' : 'Вкл');
        }
        this.display(view);
    }
}

module.exports = Session;
