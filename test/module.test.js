'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const loadModule = require('../test-support/load-module');

const definition = loadModule();

function makeInstance(config = {}) {
	return Object.assign(Object.create(definition), {
		identifier: 'module_1',
		config: { ...definition.defaults, ...config },
		updateDom() {},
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
