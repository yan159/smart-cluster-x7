'use strict';

const signals = require('./signals.js');
const render = require('./render.js');
const profile = require('./profile.js');
const { AutoStop, balanceLabel } = require('./autostop.js');
const consumption = require('./consumption.js');
const Model = require('./model.js');
const health = require('./health.js');
const history = require('./history.js');
const appearance = require('./appearance.js');
const version = '1.10.1';

const labels = { oil: 'Масло двигателя', coolant: 'Антифриз', atf: 'Масло АКПП' };
const on = flag => flag ? 'Вкл' : 'Выкл';

class Session {
    constructor(builders, display, service) {
        this.reportUntil = 0;
        this.pendingMark = null;
        this.editor = new appearance.Editor();
        this.builders = builders;
        this.display = display;
        this.service = service || { watch: signals.watch, start: render.start, now: signals.clock,
            history:history.storage(process.cwd()), store: profile.storage(process.cwd()) };
        this.archive = this.service.history;
        this.logs = [];
        this.page = -1;
        this.eraseUntil = 0;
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
        this.msaId = 0;
        this.timer = new AutoStop();
        this.meter = new consumption.Meter(builders,()=>this.service.now());
        this.menuVisible = false;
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
        this.logs = this.archive && this.p.keepTrips ? this.archive.read() : [];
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
        this.syncTimer();
        this.interval = setInterval(() => this.check(), 200);
        this.check();
    }

    syncTimer() {
        const token=++this.msaId;
        if (this.closeMsa) this.closeMsa();
        this.closeMsa=null;
        delete this.values.samples.statusPushButtonMSA2;
        this.timer=new AutoStop();
        if (!this.stopWatch || !this.p.stopTimer) return;
        const watch=this.service.watchMsa || signals.watchMsa;
        this.closeMsa=watch(this.builders,(field,value,time)=>{
            if (token!==this.msaId) return;
            this.values.receive(field,value,time);
            this.check(true);
        });
    }

    stop(note) {
        this.generation++;
        const close = this.stopLayer;
        this.stopLayer = null;
        this.note = note;
        if (!this.menuVisible) this.meter.stop();
        this.shown = false;
        this.requested = null;
        this.parkingLayer = false;
        if (close) close();
    }

    disable(reason) {
        this.stop(reason || '');
        this.watchId++;
        clearInterval(this.interval);
        if (this.stopWatch) this.stopWatch();
        this.stopWatch = null;
        this.syncTimer();
        this.meter.stop();
        this.model = new Model();
        this.summaryOpen = false;
        this.page = -1;
        this.logs = [];
        this.eraseUntil = 0;
        this.healthPage = 0;
        this.values = new signals.Readings();
        this.check();
    }

    save() {
        this.saveFailed = !!(this.store && !this.store.save(this.p));
        this.saved = this.saveFailed ? 'Ошибка записи профиля' : 'Настройки сохранены';
    }

    press(name) {
        this.reportUntil = 0;
        if (!this.pendingMark || name !== this.pendingMark.action) this.pendingMark = null;
        if (name !== 'erase') this.eraseUntil = 0;
        if (name === 'master') {
            this.p.enabled = !this.stopWatch;
            this.save();
            return this.p.enabled ? this.enable() : this.disable();
        }
        const data = this.values.read(this.service.now());
        if (!this.stopWatch || !data.ready || name === 'enabled') {
            return;
        } else if (name === 'dpfSet' || name === 'dpfClear') {
            const now = this.service.now();
            const km = name === 'dpfSet' ? data.odometer : null;
            if (name === 'dpfSet' ? !km : this.p.dpfMark === null) {
                this.pendingMark = null;
            } else if (this.pendingMark && this.pendingMark.km === km && now < this.pendingMark.until) {
                this.p.dpfMark = km;
                this.pendingMark = null;
                this.save();
            } else this.pendingMark = {action:name,km,until:now+5000};
        } else if (appearance.controls.includes(name)) {
            this.editor.press(this.p,name);
            if (name !== 'widget' && name !== 'editLook') this.save();
        } else if (name === 'health') {
            this.healthPage = health.next(this.healthPage);
        } else if (name === 'summary') {
            this.page = -1;
            this.summaryOpen = !this.summaryOpen;
        } else if (name === 'archive') {
            if (!this.logs.length && this.summaryOpen) this.summaryOpen = false;
            if (this.logs.length) {
                this.page = (this.page+1)%this.logs.length;
                this.summaryOpen = true;
            }
        } else if (name === 'erase') {
            const now = this.service.now();
            if (now < this.eraseUntil) {
                this.eraseUntil = 0;
                if (this.archive && this.archive.save([])) {
                    this.logs = [];
                    this.page = -1;
                    this.summaryOpen = false;
                    this.saved = 'История очищена';
                } else this.saved = 'Ошибка очистки истории';
            } else this.eraseUntil = now+5000;
        } else if (name === 'reset' || (Object.prototype.hasOwnProperty.call(this.p, name) &&
            typeof this.p[name] !== 'object')) {
            this.stop('');
            this.page = -1;
            this.summaryOpen = false;
            if (name === 'reset') {
                this.editor = new appearance.Editor();
                this.p = profile.normalize({enabled:true});
                this.model = new Model();
            } else {
                profile.next(this.p, name);
                // Set the preferred handoff layout once. Later manual choices still apply.
                if (name === 'replaceMap' && this.p.replaceMap) this.p.layout = 'corners';
            }
            if (name === 'reset' || name === 'stopTimer') this.syncTimer();
            if (name === 'reset' || name === 'fuelBar') {
                this.meter.stop();
                this.timer.samples=[];
            }
            if (name === 'reset' || name === 'keepTrips') {
                this.logs = this.archive && this.p.keepTrips ? this.archive.read() : [];
            }
            this.retryAt = 0;
            this.save();
        }
        this.check();
    }

    items(data, mode) {
        const rows = this.primary(data,mode);
        if (this.stopWatch && this.p.enabled && this.p.stopTimer && mode!=='center' && mode!=='replacement') {
            const timer=this.timer.item(data,this.p);
            if (timer) return rows.concat([timer]);
        }
        if (!this.stopWatch || !this.p.fuelBar || !this.p.enabled ||
            !(data.ready || (data.gear === 'D' && Number.isFinite(data.kmh)))) return rows;
        // The strip alone never takes over the BMW map or prolongs warmup.
        if ((mode === 'replacement' || mode === 'center') && !rows.length) return rows;
        const counter = this.model.counter(data,this.p.barCounter);
        const mean = data.time.trip >= this.model.since ? counter.fuel : null;
        const bar = consumption.card(data,this.p,mean,this.meter.rate(data,this.model.since));
        const duplicate = this.p.barCounter !== 'off' && Number.isFinite(mean) &&
            rows.some(r=>r[0]==='FUEL' && (r[3]==='highway' ? this.p.highwayFuel : this.p.cityCounter)===this.p.barCounter);
        return (duplicate ? rows.filter(r=>r[0]!=='FUEL') : rows).concat([bar]);
    }

    primary(data, mode) {
        if (!this.stopWatch) return [];
        // Also request a renderer check when no normal cards are visible.
        // Only the map overlay can actually receive a trip card.
        if ((!mode || mode==='map') && this.p.enabled && this.p.parkReport &&
            data.ready && data.now<this.reportUntil) {
            const card=this.model.trip.parkedCard(this.p.night && data.night,this.p.stopTimer && this.timer);
            if (card) return [card];
        }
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
                const data = this.values.read(t);
                const sport = data.hasMode && data.sport && data.time.mode >= this.model.since;
                const items=this.items(data,mode);
                this.parkingLayer=items.some(item=>item[0]==='TRIP');
                return appearance.decorate(items,this.p,sport);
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

    sportLabel(data) {
        const title = 'Sport    ' + on(this.p.sport);
        if (!this.stopWatch || !this.p.sport) return title;
        if (!data.hasMode) return title + '    Нет сигнала режима';
        if (!data.sport) return title + '    Спортивный режим не выбран';
        if (this.model.temperatures(data,this.p,false).length) return title + '    Активен, идет прогрев';
        if (data.gear !== 'D') return title + '    Активен, показ только в D';
        if (this.p.sportView === 'standard' && !this.p.torque && !this.p.boost && !this.p.power) return title + '    Показатели выключены';
        if (!this.model.sportCards(data,this.p).some(row=>row[0]==='GEAR' || Number.isFinite(row[2]))) return title + '    Нет свежих показателей';
        return title + '    Активен';
    }

    check(deferPaint) {
        const now = this.service.now(), data = this.values.read(now);
        this.model.update(data, this.p);
        const tripNow = this.model.trip;
        if (this.stopWatch && this.p.enabled && this.p.stopTimer) {
            this.timer.update(data,tripNow.departure,this.p.fuelBar ? this.meter.sample : null,this.p.restartMl);
        }
        if (!data.ready || (this.pendingMark && (now >= this.pendingMark.until ||
            (this.pendingMark.action === 'dpfSet' && data.odometer !== this.pendingMark.km)))) this.pendingMark = null;
        if (data.ready && tripNow.km > 0 && !tripNow.recorded) {
            tripNow.recorded = true;
            this.reportUntil = now+12000;
            // A previous failure in D must not delay the first parking frame.
            if (this.p.parkReport) this.retryAt=0;
            const end = this.model.finished;
            tripNow.warm = end !== null && end >= tripNow.departure ? end-this.model.started : null;
            if (this.p.keepTrips && this.archive) {
                const row = history.clean(Object.assign({},tripNow,{stopNetMl:this.p.stopTimer && this.timer.count ? this.timer.netMl : null}));
                const rows = [row].concat(this.logs).slice(0,10);
                if (row && this.archive.save(rows)) this.logs = rows;
                else this.saved = 'Ошибка сохранения поездки';
            }
        }
        if (!data.ready) {
            // Revoke an active parking layer now, even when D has other cards.
            if (this.parkingLayer) this.stop('');
            this.reportUntil = 0;
            this.eraseUntil = 0;
            this.page = -1;
            this.summaryOpen = false;
            this.healthPage = 0;
        }
        const items = this.items(data, this.requested || this.shown);
        if (this.stopLayer && !items.length) this.stop('');
        if (!this.stopLayer && items.length && now >= this.retryAt) this.start();
        this.meter.update(data,!!(this.stopWatch && this.p.enabled && this.p.fuelBar &&
            ((this.shown && items.some(i=>i[0]==='FLOW')) || (data.ready && this.menuVisible))));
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
                const sportName = {standard:'Sport',pro:'Sport Pro',dynamics:'Динамика'}[this.p.sportView];
                const scene = first[0]==='FLOW' && first[6].stop ? 'Start/Stop' : ({park:'Сводка поездки',flow:'Расход',sport:sportName,city:'Город',highway:'Трасса',travel:'Путешествие',diesel:'Дизель'})[first[3]] || 'Температуры';
                status = this.shown === 'replacement' ? 'Прогрев вместо карты BMW в P' :
                    this.shown === 'center' ? 'По центру    Температуры' : 'На карте    ' + scene;
            } else status = this.note || 'Ожидание карты';
        }
        if (this.saveFailed) status = 'Не удалось сохранить настройки';
        const city = this.model.counter(data,this.p.cityCounter);
        const highway = this.model.counter(data,this.p.highwayFuel);
        const peakG = tripNow.peaks;
        const mark = this.p.dpfMark;
        const distance = !data.ready ? 'доступно в P' : mark === null ? 'нет отметки' :
            !data.odometer || data.odometer < mark ? 'нет данных' : (data.odometer-mark)+' км';
        const pending = this.pendingMark && this.pendingMark.action;
        const view = {
            flowTest:!this.p.fuelBar || !this.stopWatch ? 'Источники расхода    Выкл' :
                data.ready ? this.meter.report() : 'Источники расхода    проверка в P',
            stopTimer:'Таймер Start/Stop    '+on(this.p.stopTimer),
            restartMl:'Расход на запуск    '+this.p.restartMl.toFixed(1).replace('.',',')+' мл',
            stopInfo:!this.stopWatch || !this.p.stopTimer ? 'Без замера    1,0 л/ч' :
                data.msa===null ? 'Start/Stop    нет сигнала MSA' :
                'MSA    '+on(data.msa)+'    '+this.timer.reference(this.p.restartMl),
            stopStats:!this.stopWatch || !this.p.stopTimer ? 'Автостопы    учет выключен' :
                data.ready ? this.timer.summary() : 'Автостопы    итоги в P',
            stopBalance:!this.stopWatch || !this.p.stopTimer ? 'Баланс    учет выключен' :
                data.ready ? this.timer.balance() : 'Оценка в мл доступна в P',
            fuelBar:'Шкала расхода    '+on(this.p.fuelBar),
            barStyle:'Стиль полосы    '+({classic:'Как сейчас',performance:'M Performance',line:'Тонкая линия',wings:'Два крыла'})[this.p.barStyle],
            barPosition:'Позиция шкалы    '+({bottom:'Снизу',top:'Сверху',left:'Слева',right:'Справа'})[this.p.barPosition],
            barCounter:'Средний на шкале    '+this.model.counter(data,this.p.barCounter).name,
            flowInfo:'Мгновенный расход    '+(!this.p.fuelBar || !this.stopWatch ? 'Выкл' : this.meter.describe(data)),
            sportView:'Вид Sport    '+({standard:'Стандарт',pro:'Sport Pro',dynamics:'Динамика'})[this.p.sportView],
            gPeaks:'Пики G в D    '+(!data.ready ? 'доступны в P' : peakG.accel === undefined ? 'нет данных' :
                'разгон '+peakG.accel.toFixed(2)+'    торможение '+peakG.brake.toFixed(2)),
            dieselView:'Дизельный монитор    '+({engine:'Обороты и температуры',turbo:'Турбина',fuel:'Топливо'})[this.p.dieselView],
            engineInfo:'Двигатель    '+(data.rpm === null ? 'нет данных' : data.rpm+' об/мин')+
                (data.gearNumber ? '    D'+data.gearNumber : ''),
            motorTime:'Мотор    '+Math.floor(this.model.engineTime/60000)+' мин    На месте    '+
                Math.floor(this.model.standingTime/60000)+' мин',
            dpfInfo:'DPF    Сажа и регенерация недоступны',
            dpfDistance:'От ручной отметки DPF    '+distance,
            dpfSet: pending === 'dpfSet' ? 'Подтвердить отметку    '+data.odometer+' км' :
                'Поставить отметку DPF    '+(!data.ready ? 'доступно в P' : data.odometer ? data.odometer+' км' : 'нет пробега'),
            dpfClear: pending === 'dpfClear' ? 'Нажмите еще раз для удаления' : 'Удалить отметку DPF',
            master: this.stopWatch ? 'Выключить Smart Cluster' : 'Включить Smart Cluster',
            status,
            park: this.stopWatch ? 'Селектор ' + data.gear + '     Скорость ' + speed + ' км/ч' : 'Для запуска нажмите первую строку',
            replaceMap: 'Заменять карту BMW при прогреве    ' + on(this.p.replaceMap),
            warmInfo: this.model.progress(now,this.p) || 'Оценка прогрева    нет прогноза',
            parkReport:'Сводка на карте в P    '+on(this.p.parkReport),
            archive: 'История в P    ' + (this.p.keepTrips ? this.logs.length+' из 10' : 'Выкл'),
            keepTrips: 'Сохранять 10 поездок    ' + on(this.p.keepTrips),
            erase: now < this.eraseUntil ? 'Нажмите еще раз для очистки' : 'Очистить историю поездок',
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
            base: 'Обычный вид    ' + ({map:'Карта',city:'Город',highway:'Трасса',travel:'Путешествие',diesel:'Дизель'})[this.p.base],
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
            tank:['В баке',' л',data.tank], range:['Запас хода',' км',data.range]};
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
        view.sport = this.sportLabel(data);
        const titles = {boost:'Наддув', power:'Мощность', torque:'Момент'};
        for (const k of Object.keys(titles)) {
            const cell = metrics.find(row => row[0] === k.toUpperCase());
            view[k] = titles[k] + '    ' + (!this.p[k] ? 'Выкл' : cell ? cell[1] : this.stopWatch ? 'нет данных' : 'Вкл');
        }
        if ((this.summaryOpen || now < this.reportUntil) && data.ready && !this.saveFailed) {
            const item = this.page < 0 ? tripNow : this.logs[this.page];
            if (item && item.km > 0) {
                const report = history.card(item,this.p.units);
                view.status = report.detail;
                view.park = report.peaks;
                view.summary = report.line;
                if (this.page>=0) view.stopBalance=balanceLabel(item.stopNetMl);
                view.archive = this.logs.length ? (this.page < 0 ? 'Открыть историю' :
                    'История    '+(this.page+1)+'/'+this.logs.length+'    Следующая поездка') : this.summaryOpen ? 'Закрыть сводку' : 'История в P    Выкл';
            }
        }
        Object.assign(view,this.editor.labels(this.p));
        this.display(view);
    }
}

module.exports = Session;
