'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const definition = require('../test-support/load-node-helper')();

function makeHelper(readInverter) {
	const helper = Object.assign(Object.create(definition), {
		readInverter,
		sent: [],
		sendSocketNotification(...args) { this.sent.push(args); },
	});
	helper.start();
	return helper;
}

const payload = { identifier: 'm1', host: '10.0.0.5', port: 8899, unitId: 1, loggerSerial: null, socRegister: null };
const readings = { soc: 80, power: 500, voltages: [230], settings: { capacity: 5, minCharge: 10 } };
const result = { ...readings, serial: 7, deviceType: 3 };

test('only the connection options from config.js are accepted', async t => {
	global.config = { modules: [{ module: 'clock' }, { module: 'magic-mirror-deye', config: { host: '10.0.0.5' } }] };
	t.after(() => delete global.config);
	const hosts = [];
	const helper = makeHelper(async ({ host }) => { hosts.push(host); return result; });

	await helper.socketNotificationReceived('DEYE_GET_READINGS', { ...payload, host: '10.0.0.6' });
	await helper.socketNotificationReceived('DEYE_GET_READINGS', { ...payload, port: 22 });
	await helper.socketNotificationReceived('DEYE_GET_READINGS', { ...payload, unitId: 2 });
	await helper.socketNotificationReceived('DEYE_GET_READINGS', payload);
	await helper.socketNotificationReceived('DEYE_GET_READINGS', null);

	assert.deepEqual(hosts, ['10.0.0.5']);
	assert.deepEqual(helper.sent, [
		['DEYE_ERROR', { identifier: 'm1' }],
		['DEYE_ERROR', { identifier: 'm1' }],
		['DEYE_ERROR', { identifier: 'm1' }],
		['DEYE_READINGS', { identifier: 'm1', ...readings }],
		['DEYE_ERROR', { identifier: undefined }],
	]);
});

test('detected values are reused, and forgotten after a failure', async () => {
	const seen = [];
	let fail = false;
	const helper = makeHelper(async ({ serial }) => {
		seen.push(serial);
		if (fail) {
			throw new Error('offline');
		}
		return result;
	});
	await helper.getReadings(payload);
	fail = true;
	await assert.rejects(helper.getReadings(payload));
	fail = false;
	await helper.getReadings(payload);
	assert.deepEqual(seen, [undefined, 7, undefined]);
});

test('two inverters behind one logger are read separately, one at a time', async () => {
	let active = 0;
	let calls = 0;
	const helper = makeHelper(async ({ unitId }) => {
		calls++;
		assert.equal(++active, 1);
		await new Promise(resolve => setTimeout(resolve, 5));
		active--;
		return { ...result, soc: unitId * 10 };
	});
	const results = await Promise.all([1, 2, 1].map(unitId => helper.getReadings({ ...payload, unitId })));
	assert.deepEqual(results.map(({ soc }) => soc), [10, 20, 10]);
	assert.equal(calls, 2);
});

test('the module and the helper agree on the connection defaults', t => {
	const { defaults } = require('../test-support/load-module')();
	const { port, unitId, loggerSerial, socRegister } = defaults;
	global.config = { modules: [{ module: 'magic-mirror-deye', config: { host: '10.0.0.5' } }] };
	t.after(() => delete global.config);
	assert.equal(definition.isConfigured({ host: '10.0.0.5', port, unitId, loggerSerial, socRegister }), true);
});
