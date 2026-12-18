'use strict';

const OnlineApp = require('oap-sdk/src/core/OnlineApp.js');
const builders = require('oap-sdk/src/someip/someipBuilders');
const Session = require('./session.js');
const { clock } = require('./signals.js');

const labels = ['flowTest', 'stopInfo', 'stopStats', 'stopBalance', 'flowInfo', 'status', 'park', 'saved', 'warmInfo', 'peaks', 'driving', 'gPeaks', 'engineInfo', 'motorTime', 'dpfInfo', 'dpfDistance'];
const keys = ['master', 'status', 'park', 'replaceMap', 'summary', 'stopBalance', 'parkReport', 'archive', 'health', 'fuelBar', 'barStyle', 'barPosition', 'barCounter', 'flowInfo', 'flowTest', 'stopTimer', 'restartMl', 'stopInfo', 'stopStats', 'layout', 'temperatures', 'oil', 'coolant', 'atf', 'warmInfo', 'oilLimit', 'coolantLimit', 'atfLimit', 'sport', 'sportView', 'gPeaks', 'boost', 'power', 'torque', 'graph', 'peaks', 'units', 'night', 'base', 'dieselView', 'engineInfo', 'motorTime', 'dpfInfo', 'dpfDistance', 'dpfSet', 'dpfClear', 'city', 'cityCounter', 'speedSource', 'avg', 'fuel', 'highway', 'highwayFuel', 'range', 'tank', 'switching', 'endurance', 'rest', 'driving', 'editLook', 'theme', 'size', 'opacity', 'widget', 'position', 'resetLook', 'keepTrips', 'erase', 'saved', 'reset'];
function yes(v) { return v === true || v === 1 || v === 'true' || v === '1'; }

class SmartCluster extends OnlineApp {
    constructor() {
        super();
        this.x7 = new Session(builders, view => this.paint(view));
        this.cells = {};
        this.written = {};
        this.presses = {};
        this.foregroundX7 = false;
        // The manager restarts autostart apps on exit. Stay idle on a failed startup.
        this.on('appStatusProxyReady', () => this.activeX7());
        this.on('initialized', () => this.setupX7().catch(() => this.idleX7()));
        this.on('entryPointExecute', id => {
            if (!this.readyX7) this.pendingEntryX7 = id;
            else this.openX7(id).catch(() => {});
        });
        this.on('changeVisibility', ev => {
            if (!ev || ev.visible === undefined) return;
            if (yes(ev.visible)) this.showX7();
            else this.hideX7();
        });
        this.on('error', () => {
            if (!this.endingX7 && this.x7.stopWatch) this.x7.disable('Ошибка iDrive. Включите повторно');
        });
        this.on('shutdown', () => this.exitX7());
    }

    activeX7() {
        if (this.endingX7) return;
        return Promise.resolve().then(() => this.registerActive()).catch(() => {});
    }

    idleX7() {
        this.x7.disable();
        if (!this.endingX7 && !this.acknowledgedX7) {
            this.acknowledgedX7 = true;
            Promise.resolve().then(() => this.initialized()).catch(() => {});
        }
    }

    async readyBackgroundX7() {
        if (this.endingX7) return;
        this.acknowledgedX7 = true;
        await this.initialized();
        if (!this.endingX7) this.x7.resume();
    }

    async setupX7() {
        await this.activeX7();
        if (this.endingX7) return;
        const ui = this.rhmiApplication;
        if (!ui) return this.readyBackgroundX7();
        const state = ui.getByName('ST_X7');
        const ids = {};
        keys.forEach(name => {
            const component = ui.getByName(name);
            this.cells[name] = component;
            if (labels.includes(name)) return;
            component.on('action', () => this.pressX7(name));
            try {
                const id = Number(component.getId());
                if (Number.isInteger(id)) ids[id] = name;
            } catch (_) { /* The component action still works without a raw event ID. */ }
        });
        ui.on('userEvent', e => {
            if (e && e.eventType === 'ACTION' && ids[Number(e.sourceId)]) this.pressX7(ids[Number(e.sourceId)]);
        });
        state.on('visible', e => {
            if (e && yes(e.visible)) this.showX7();
            else this.hideX7();
        });
        ui.on('applicationStackChanged', stack => {
            if (!stack || typeof stack !== 'object' || !Object.keys(stack).length) return;
            // On return iDrive may send only the restored stack, without another page event.
            if (Object.prototype.hasOwnProperty.call(stack, 'ROOT_APP')) this.showX7();
            else this.hideX7();
        });
        ui.on('restoreHmi', () => {
            this.written = {};
            this.x7.check();
        });
        await state.updateResources();
        this.uuidX7 = this.appDescription.application.entryPoints[0].uuid;
        const entry = this.getEntryPoints().find(e => e.getDescription().uuid === this.uuidX7);
        await entry.init();
        await ui.mapEntryState(this.uuidX7, state);
        await entry.setAvailability('ENABLED');
        const info = this.getVisibilityData && this.getVisibilityData();
        const reason = (info && info.reason) || this.startReason;
        const active = ['ENTRY_POINT', 'LUM', 'BOOKMARK', 'START_WIDGET', 'TRIGGER_HMI', 'SPEECH_COMMAND'].indexOf(reason) >= 0;
        await this.readyBackgroundX7();
        if (this.endingX7) return;
        this.readyX7 = true;
        if (active || this.foregroundX7) this.showX7();
        const last = this.getLastExecutedEntryPointUuid && this.getLastExecutedEntryPointUuid();
        const tapped = this.pendingEntryX7;
        this.pendingEntryX7 = null;
        if (tapped || (active && last)) await this.openX7(tapped || last).catch(() => {});
    }

    async openX7(id) {
        if (this.endingX7 || !this.readyX7 || id !== this.uuidX7) return;
        this.showX7();
        await this.rhmiApplication.openEntryState(id);
    }

    showX7() {
        if (this.endingX7) return;
        this.foregroundX7 = true;
        this.x7.menuVisible = true;
        if (!this.readyX7 || this.reportedX7) return;
        this.reportedX7 = true;
        // Reporting visibility is best effort. A late rejection cannot hide a newer screen.
        this.activeX7();
        Promise.resolve().then(() => {
            if (this.reportedX7 && !this.endingX7) return this.registerHmiVisible();
        }).catch(() => {});
        this.written = {};
        this.x7.check();
    }

    hideX7() {
        this.foregroundX7 = false;
        this.x7.menuVisible = false;
        if (this.reportedX7) {
            this.reportedX7 = false;
            Promise.resolve().then(() => this.unregisterHmiVisible()).catch(() => {});
        }
    }

    pressX7(name) {
        const time = clock();
        if (!this.readyX7 || this.endingX7 || time - this.presses[name] < 300) return;
        this.presses[name] = time;
        // Only a bound control's explicit ACTION reaches here. It can precede visibility.
        if (!this.foregroundX7) this.showX7();
        try {
            this.x7.press(name);
        } catch (_) {
            this.x7.disable('Ошибка запуска. Включите повторно');
        }
    }

    paint(view) {
        if (!this.readyX7 || !this.foregroundX7) return;
        keys.forEach(name => {
            if (view[name] === this.written[name]) return;
            this.written[name] = view[name];
            const written = this.written;
            Promise.resolve().then(() => {
                if (written !== this.written || written[name] !== view[name] || !this.foregroundX7) return;
                return this.cells[name].setValue(0, 'Text', view[name], 'Text');
            }).catch(() => {
                if (written[name] === view[name]) delete written[name];
            });
        });
    }

    exitX7() {
        if (this.endingX7) return;
        this.endingX7 = true;
        this.x7.disable();
        this.hideX7();
        Promise.resolve().then(() => this.destroyBundles()).catch(() => {}).then(() => process.exit(0));
    }
}

const app = new SmartCluster();
app.start().catch(() => app.idleX7());
