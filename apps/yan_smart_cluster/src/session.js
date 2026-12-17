'use strict';

const signals = require('./signals.js');
const render = require('./render.js');
const strip = require('./strip.js');

const labels = { oil: 'Масло двигателя', coolant: 'Антифриз', atf: 'Масло АКПП' };

class Session {
    constructor(builders, display, service) {
        this.builders = builders;
        this.display = display;
        this.service = service || { watch: signals.watch, start: render.start, now: signals.clock };
        this.metrics = { oil: true, coolant: true, atf: true };
        this.stopWatch = null;
        this.stopLayer = null;
        this.values = new signals.Readings();
        this.note = 'Виджеты выключены';
    }

    enable() {
        this.note = 'Проверка датчиков';
        this.values = new signals.Readings();
        this.stopWatch = this.service.watch(this.builders, (field, value, time) => {
            this.values.receive(field, value, time);
            this.check();
        });
        this.interval = setInterval(() => this.check(), 200);
        this.check();
    }

    stop(note) {
        if (this.stopLayer) this.stopLayer();
        this.stopLayer = null;
        this.note = note;
        this.shown = false;
        clearTimeout(this.deadline);
    }

    disable() {
        this.stop('Виджеты выключены');
        clearInterval(this.interval);
        if (this.stopWatch) this.stopWatch();
        this.stopWatch = null;
        this.values = new signals.Readings();
        this.check();
    }

    reason(data) {
        if (!this.stopWatch) return 'Сначала включите Smart Cluster';
        if (!data.ready) return 'Нужны P и скорость 0 км/ч';
        if (!strip.rows(data, this.metrics).length) return 'Нет выбранных свежих температур';
        return '';
    }

    press(name) {
        if (name === 'master') return this.stopWatch ? this.disable() : this.enable();
        if (name === 'preview') {
            if (this.stopLayer) this.stop('Показ остановлен');
            else this.preview();
        } else if (Object.prototype.hasOwnProperty.call(this.metrics, name)) {
            this.metrics[name] = !this.metrics[name];
            if (this.stopLayer) this.stop('Настройки изменены. Повторите тест');
        }
        this.check();
    }

    preview() {
        const now = this.service.now();
        const reason = this.reason(this.values.read(now));
        if (reason) return this.stop(reason);
        this.until = now + 30000;
        this.note = 'Проверка карты';
        try {
            this.stopLayer = this.service.start(() => {
                const t = this.service.now(), data = this.values.read(t);
                if (!this.stopLayer || t >= this.until || this.reason(data)) return [];
                return strip.rows(data, this.metrics);
            }, msg => {
                this.stop(msg);
                this.check();
            }, () => { this.shown = true; });
            this.deadline = setTimeout(() => {
                this.stop('Тест завершен');
                this.check();
            }, 30000);
        } catch (_) {
            this.stop('Нет связи с картой');
        }
    }

    check() {
        const now = this.service.now();
        const data = this.values.read(now);
        const reason = this.reason(data);
        if (this.stopLayer && (reason || now >= this.until)) this.stop(reason || 'Тест завершен');
        const speed = data.kmh === null ? '?' : data.kmh === 0 ? '0' : '>0';
        const view = {
            master: this.stopWatch ? 'Выключить Smart Cluster' : 'Включить Smart Cluster',
            status: this.shown ? 'Карта 1088x480  |  Осталось ' + Math.ceil((this.until - now) / 1000) + ' с' :
                this.note === 'Проверка датчиков' ? reason || 'Можно запустить тест' : this.note,
            park: this.stopWatch ? 'Селектор ' + data.gear + '     Скорость ' + speed + ' км/ч' : 'Тест только на стоянке, без маршрута',
            preview: this.stopLayer ? 'Остановить показ' : 'Показать на карте на 30 с'
        };
        Object.keys(labels).forEach(k => {
            const value = Number.isInteger(data[k]) ? data[k] + ' °C' : 'нет данных';
            view[k] = labels[k] + '    ' + (!this.metrics[k] ? 'Выкл' : this.stopWatch ? value : 'Вкл');
        });
        this.display(view);
    }
}

module.exports = Session;
