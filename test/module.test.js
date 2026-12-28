'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const loadModule = require('../test-support/load-module');

const definition = loadModule();
global.config = { language: 'en' };

function makeInstance(config = {}) {
	return Object.assign(Object.create(definition), {
		identifier: 'module_1',
		config: { ...definition.defaults, ...config },
		updateDom() {},
		notifications: [],
		sendNotification(...args) { this.notifications.push(args); },
		translate: (key, values = {}) => [key, ...Object.values(values)].join(' '),
	});
}

test('reads once a minute by default, never more often than every 10 seconds', () => {
	assert.equal(makeInstance().getUpdateTimerInterval(), 60000);
	assert.equal(makeInstance({ updateInterval: 300 }).getUpdateTimerInterval(), 300000);
	assert.equal(makeInstance({ updateInterval: 1 }).getUpdateTimerInterval(), 10000);
});

test('the colour level follows the charge', () => {
	const levelAt = soc => Object.assign(makeInstance(), { soc }).getLevel();
	assert.deepEqual([100, 51, 50, 21, 20, 0].map(levelAt),
		['normal', 'normal', 'warning', 'warning', 'critical', 'critical']);
});

test('a failure keeps the last charge, which goes stale with time', () => {
	const instance = makeInstance();
	instance.socketNotificationReceived('DEYE_READINGS', { identifier: 'module_1', soc: 80 });
	instance.socketNotificationReceived('DEYE_ERROR', { identifier: 'module_1' });
	assert.equal(instance.soc, 80);
	assert.equal(instance.isStale(instance.updatedAt + 5 * 60000), false);
	assert.equal(instance.isStale(instance.updatedAt + 7 * 60000), true);
});

test('a long update interval alone does not make the data stale', () => {
	const instance = Object.assign(makeInstance({ updateInterval: 1800 }), { updatedAt: 0 });
	assert.equal(instance.isStale(30 * 60000), false);
	assert.equal(instance.isStale(36 * 60000), true);
});

test('answers for another instance are ignored', () => {
	const instance = makeInstance();
	instance.socketNotificationReceived('DEYE_READINGS', { identifier: 'module_2', soc: 80 });
	assert.equal(instance.soc, null);
});

test('the voltage colour follows the distance to the limits', () => {
	const instance = makeInstance();
	assert.deepEqual([0, 206.9, 207, 217.9, 218, 230, 242, 242.1, 253, 253.1].map(v => instance.getVoltageLevel(v)), [
		'critical', 'critical', 'warning', 'warning', 'normal', 'normal', 'normal', 'warning', 'warning', 'critical',
	]);
});

function receive(instance, readings) {
	instance.socketNotificationReceived('DEYE_READINGS', {
		identifier: 'module_1', soc: 60, power: 0, voltages: [230, 230, 230],
		settings: { capacity: 16, minCharge: 10 }, ...readings,
	});
}

test('the battery is idle up to idlePower in both directions', () => {
	const stateAt = power => Object.assign(makeInstance(), { power }).getBatteryState();
	assert.deepEqual([null, 0, 150, -150, 151, -151].map(stateAt),
		['idle', 'idle', 'idle', 'idle', 'discharging', 'charging']);
});

test('the time left counts down to the minimum charge at the average power', () => {
	const instance = makeInstance();
	receive(instance, { power: 1000 });
	assert.equal(instance.getHoursLeft(), 8); // 50% of 16 kWh at 1 kW
	receive(instance, { power: 3000 });
	assert.equal(instance.getHoursLeft(), 4);
	receive(instance, { power: 1000, soc: 5 });
	assert.equal(instance.getHoursLeft(), null);
});

test('while charging, the time counts up to a full battery', () => {
	const instance = makeInstance();
	receive(instance, { power: 3000 });
	receive(instance, { power: -1000 }); // the discharge readings no longer count
	assert.equal(instance.getHoursLeft(), 6.4); // 40% of 16 kWh at 1 kW
	receive(instance, { power: -3000 });
	assert.equal(instance.getHoursLeft(), 3.2);
	receive(instance, { power: -300, soc: 100 });
	assert.equal(instance.getHoursLeft(), null);
	receive(instance, { power: 0 });
	assert.equal(instance.getHoursLeft(), null);
});

test('configured capacity and minimum charge win over the inverter', () => {
	const instance = makeInstance({ batteryCapacity: 10, minCharge: 0 });
	receive(instance, { power: 1000 });
	assert.equal(instance.getHoursLeft(), 6);
});

test('without a known capacity there is no time left', () => {
	const instance = makeInstance();
	receive(instance, { power: 1000, settings: { capacity: null, minCharge: 10 } });
	assert.equal(instance.getHoursLeft(), null);
});

test('time is shown in minutes, tenths of an hour, then whole hours', () => {
	const instance = makeInstance();
	assert.deepEqual([0.5, 3.52, 9.97, 11.4].map(hours => instance.formatHours(hours)), ['minutes 30', 'hours 3.5', 'hours 10', 'hours 11']);
});

test('only a change of the grid state is announced', () => {
	const instance = makeInstance();
	const titles = () => instance.notifications.map(([, { title }]) => title);
	receive(instance, { voltages: [0, 0, 0] }); // already off at start
	assert.deepEqual(titles(), []);
	receive(instance, {});
	receive(instance, { voltages: [230, 0, 0] }); // one phase is still alive
	receive(instance, { voltages: [0, 3, 0] });
	receive(instance, { voltages: [0, 0, 0] });
	assert.deepEqual(titles(), ['grid_on', 'grid_off'].map(key => `<span class="bright">${key}</span>`));
	assert.equal(instance.notifications[1][1].message, 'battery 60');
});

test('grid alerts can be turned off', () => {
	const instance = makeInstance({ gridAlerts: false });
	receive(instance, {});
	receive(instance, { voltages: [0, 0, 0] });
	assert.deepEqual(instance.notifications, []);
});

test('the module is dimmed also when the server stops answering', () => {
	let renders = 0;
	const instance = Object.assign(makeInstance({ host: '10.0.0.5' }), { sendSocketNotification() {}, updateDom() { renders++; } });
	instance.requestReadings(); // nothing to dim yet
	receive(instance, {});
	instance.requestReadings();
	assert.equal(renders, 1);
	instance.updatedAt -= 10 * 60000;
	instance.requestReadings();
	assert.equal(renders, 2);
});
