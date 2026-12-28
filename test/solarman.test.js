'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildReadRequest, takeFrame, parseRegisters, readBattery } = require('../solarman');
const startFakeLogger = require('../test-support/fake-logger');

const read = (logger, options = {}) => readBattery({
	host: '127.0.0.1', port: logger.port, unitId: 1, timeout: 1000, ...options,
});

test('a request is a V5 frame around a Modbus read', () => {
	const frame = buildReadRequest({ serial: 1234567890, sequence: 7, unitId: 1, register: 588, count: 1 });
	assert.equal(frame.toString('hex'),
		'a5170010450700d202964902' + '00'.repeat(14) + '0103024c0001' + '4465' + frame.subarray(-2).toString('hex'));
	assert.equal(takeFrame(frame).rest.length, 0);
});

test('takeFrame waits for a complete frame and rejects a corrupted one', () => {
	const frame = buildReadRequest({ serial: 1, sequence: 1, unitId: 1, register: 0, count: 1 });
	assert.equal(takeFrame(frame.subarray(0, 20)), null);
	frame[20] ^= 0xff;
	assert.throws(() => takeFrame(frame), /Corrupted/);
});

test('a Modbus exception is reported', () => {
	const frame = Buffer.concat([Buffer.alloc(25), Buffer.from([1, 0x83, 2, 0, 0]), Buffer.alloc(2)]);
	assert.throws(() => parseRegisters(frame, 1), /Modbus error 2/);
});

test('detects the serial and a three-phase inverter', async t => {
	const logger = await startFakeLogger({ 0: 5, 184: 377, 588: 87 });
	t.after(logger.close);
	assert.deepEqual(await read(logger), { soc: 87, serial: logger.serial, socRegister: 588 });
});

test('detects a single-phase inverter', async t => {
	const logger = await startFakeLogger({ 0: 3, 184: 42 });
	t.after(logger.close);
	assert.equal((await read(logger)).soc, 42);
});

test('a known serial and register need a single read', async t => {
	const logger = await startFakeLogger({ 588: 10 });
	t.after(logger.close);
	await read(logger, { serial: logger.serial, socRegister: 588 });
	assert.deepEqual(logger.requested, [588]);
});

test('an unknown inverter type and an impossible charge are errors', async t => {
	const logger = await startFakeLogger({ 0: 99, 184: 377 });
	t.after(logger.close);
	await assert.rejects(read(logger), /Unknown inverter type 99/);
	await assert.rejects(read(logger, { socRegister: 184 }), /not a battery charge/);
});

test('a wrong configured serial is an error', async t => {
	const logger = await startFakeLogger({ 588: 10 });
	t.after(logger.close);
	await assert.rejects(read(logger, { serial: 1, socRegister: 588 }), /check loggerSerial/);
});
