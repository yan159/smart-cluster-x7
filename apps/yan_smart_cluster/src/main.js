'use strict';

const OnlineApp = require('oap-sdk/src/core/OnlineApp.js');
const builders = require('oap-sdk/src/someip/someipBuilders');
const Session = require('./session.js');
const { clock } = require('./signals.js');

const keys = ['master', 'status', 'park', 'summary', 'layout', 'temperatures', 'oil', 'coolant', 'atf',
    'oilLimit', 'coolantLimit', 'atfLimit', 'sport', 'boost', 'power', 'torque', 'units', 'night',
    'base', 'city', 'speedSource', 'avg', 'fuel', 'highway', 'range', 'switching', 'saved', 'reset'];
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
        this.on('entryPointExecute', id => this.openX7(id).catch(() => this.hideX7()));
        this.on('changeVisibility', ev => {
            if (ev && ev.visible !== undefined && !yes(ev.visible)) this.hideX7();
        });
        this.on('error', () => { this.x7.disable(); this.hideX7(); });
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
            if (name === 'status' || name === 'park' || name === 'saved') return;
            if (component.getId) ids[component.getId()] = name;
            component.on('action', () => this.pressX7(name));
        });
        ui.on('userEvent', e => {
            if (e && e.eventType === 'ACTION' && ids[e.sourceId]) this.pressX7(ids[e.sourceId]);
        });
        state.on('visible', e => {
            if (e && yes(e.visible)) this.showX7();
            else this.hideX7();
        });
        ui.on('applicationStackChanged', stack => {
            if (stack && Object.keys(stack).length && !Object.prototype.hasOwnProperty.call(stack, 'ROOT_APP')) {
                this.hideX7();
            }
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
        if (active && last) await this.openX7(last);
    }

    async openX7(id) {
        if (this.endingX7 || !this.readyX7 || id !== this.uuidX7) return;
        this.showX7();
        await this.rhmiApplication.openEntryState(id);
    }

    showX7() {
        if (this.endingX7) return;
        this.foregroundX7 = true;
        if (!this.readyX7 || this.reportedX7) return;
        this.reportedX7 = true;
        Promise.all([this.registerActive(), this.registerHmiVisible()]).catch(() => this.hideX7());
        this.written = {};
        this.x7.check();
    }

    hideX7() {
        this.foregroundX7 = false;
        if (this.reportedX7) {
            this.reportedX7 = false;
            Promise.resolve().then(() => this.unregisterHmiVisible()).catch(() => {});
        }
    }

    pressX7(name) {
        const time = clock();
        if (!this.readyX7 || !this.foregroundX7 || time - this.presses[name] < 300) return;
        this.presses[name] = time;
        this.x7.press(name);
    }

    paint(view) {
        if (!this.readyX7 || !this.foregroundX7) return;
        keys.forEach(name => {
            if (view[name] === this.written[name]) return;
            this.written[name] = view[name];
            Promise.resolve().then(() => this.cells[name].setValue(0, 'Text', view[name], 'Text'))
                .catch(() => { delete this.written[name]; });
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
