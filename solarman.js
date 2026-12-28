'use strict';

// Read-only client for Deye data loggers: Modbus RTU "read holding registers"
// requests wrapped in the Solarman V5 protocol, over TCP (port 8899).

const net = require('net');

const FRAME_START = 0xa5;
const FRAME_END = 0x15;
const REQUEST_CODE = 0x4510;
const RESPONSE_CODE = 0x1510;
const HEADER_LENGTH = 11;
const TRAILER_LENGTH = 2;
const REQUEST_PREFIX_LENGTH = 15; // precedes the Modbus frame in a request payload
const RESPONSE_PREFIX_LENGTH = 14; // the same in a response payload
const MODBUS_READ = 0x03;

const DEVICE_TYPE_REGISTER = 0;
// 16 LiFePO4 cells, what "low-voltage" Deye inverters are used with.
const LOW_VOLTAGE_BATTERY = 51.2;

const THREE_PHASE = { soc: 588, power: 590, voltage: 598, phases: 3, capacity: 102, minCharge: 115 };
// Device type (register 0) -> where its readings and settings are:
// - soc: battery charge, %
// - power: battery power in powerUnit watts, signed, negative while charging
// - voltage: the first of the consecutive grid phase voltages, 0.1 V
// - capacity: battery capacity, Ah
// - minCharge: the charge at which the inverter shuts the battery down, %
const REGISTERS_BY_DEVICE_TYPE = {
	// single-phase hybrid
	0x0003: {
		soc: 184, power: 190, powerUnit: 1, voltage: 150, phases: 1,
		capacity: 204, minCharge: 217, batteryVoltage: LOW_VOLTAGE_BATTERY,
	},
	// three-phase low-voltage hybrid
	0x0005: { ...THREE_PHASE, powerUnit: 1, batteryVoltage: LOW_VOLTAGE_BATTERY },
	// three-phase high-voltage hybrid; its battery voltage varies
	0x0006: { ...THREE_PHASE, powerUnit: 10, batteryVoltage: null },
};

function crc16(bytes) {
	let crc = 0xffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) {
			crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
		}
	}
	return crc;
}

// Sum of everything between the start byte and the checksum itself.
function checksum(frame) {
	let sum = 0;
	for (let i = 1; i < frame.length - TRAILER_LENGTH; i++) {
		sum += frame[i];
	}
	return sum & 0xff;
}

function buildReadRequest({ serial, sequence, unitId, register, count }) {
	const modbus = Buffer.alloc(8);
	modbus[0] = unitId;
	modbus[1] = MODBUS_READ;
	modbus.writeUInt16BE(register, 2);
	modbus.writeUInt16BE(count, 4);
	modbus.writeUInt16LE(crc16(modbus.subarray(0, 6)), 6);

	const payloadLength = REQUEST_PREFIX_LENGTH + modbus.length;
	const frame = Buffer.alloc(HEADER_LENGTH + payloadLength + TRAILER_LENGTH);
	frame[0] = FRAME_START;
	frame.writeUInt16LE(payloadLength, 1);
	frame.writeUInt16LE(REQUEST_CODE, 3);
	frame.writeUInt16LE(sequence, 5);
	frame.writeUInt32LE(serial, 7);
	frame[HEADER_LENGTH] = 0x02; // frame type: inverter
	modbus.copy(frame, HEADER_LENGTH + REQUEST_PREFIX_LENGTH);
	frame[frame.length - 2] = checksum(frame);
	frame[frame.length - 1] = FRAME_END;
	return frame;
}

// The first complete frame in the buffer and the bytes after it, or null while
// more data is needed.
function takeFrame(buffer) {
	if (buffer.length < HEADER_LENGTH) {
		return null;
	}
	if (buffer[0] !== FRAME_START) {
		throw new Error('Unexpected data from the logger');
	}
	const length = HEADER_LENGTH + buffer.readUInt16LE(1) + TRAILER_LENGTH;
	if (buffer.length < length) {
		return null;
	}
	const frame = buffer.subarray(0, length);
	if (frame[length - 1] !== FRAME_END || frame[length - 2] !== checksum(frame)) {
		throw new Error('Corrupted frame from the logger');
	}
	return { frame, rest: buffer.subarray(length) };
}

// The register values carried by a response frame.
function parseRegisters(frame, count) {
	const modbus = frame.subarray(HEADER_LENGTH + RESPONSE_PREFIX_LENGTH, frame.length - TRAILER_LENGTH);
	const length = 3 + count * 2 + 2;
	if (modbus.length >= 3 && modbus[1] === (MODBUS_READ | 0x80)) {
		throw new Error(`The inverter rejected the request (Modbus error ${modbus[2]})`);
	}
	if (modbus.length < length || modbus[1] !== MODBUS_READ || modbus[2] !== count * 2) {
		throw new Error('The logger did not return inverter data (check loggerSerial and unitId)');
	}
	if (modbus.readUInt16LE(length - 2) !== crc16(modbus.subarray(0, length - 2))) {
		throw new Error('Corrupted inverter data');
	}
	return Array.from({ length: count }, (_, i) => modbus.readUInt16BE(3 + i * 2));
}

// Sends one request and resolves to the response frame with the same sequence
// number; other frames (e.g. the logger's heartbeats) are skipped.
function exchange(socket, request, timeout) {
	return new Promise((resolve, reject) => {
		let buffer = Buffer.alloc(0);
		const finish = (settle, value) => {
			clearTimeout(timer);
			socket.off('data', onData);
			socket.off('error', onError);
			socket.off('close', onClose);
			settle(value);
		};
		const onError = error => finish(reject, error);
		const onClose = () => finish(reject, new Error('The logger closed the connection'));
		const onData = chunk => {
			buffer = Buffer.concat([buffer, chunk]);
			try {
				for (let taken = takeFrame(buffer); taken; taken = takeFrame(buffer)) {
					buffer = taken.rest;
					const isAnswer = taken.frame.readUInt16LE(3) === RESPONSE_CODE
						&& taken.frame[5] === request[5];
					if (isAnswer) {
						finish(resolve, taken.frame);
						return;
					}
				}
			} catch (error) {
				finish(reject, error);
			}
		};
		const timer = setTimeout(() => finish(reject, new Error('The logger did not answer in time')), timeout);
		socket.on('data', onData);
		socket.on('error', onError);
		socket.on('close', onClose);
		socket.write(request);
	});
}

function connect(host, port, timeout) {
	return new Promise((resolve, reject) => {
		const socket = net.connect({ host, port });
		const timer = setTimeout(() => {
			socket.destroy();
			reject(new Error(`Could not connect to ${host}:${port} in time`));
		}, timeout);
		socket.once('connect', () => {
			clearTimeout(timer);
			// An error between two exchanges must not crash the process; the
			// next exchange reports it through its own listeners.
			socket.on('error', () => {});
			resolve(socket);
		});
		socket.once('error', error => {
			clearTimeout(timer);
			reject(error);
		});
	});
}

// The battery settings stored in the inverter, null where unknown: capacity in
// kWh and minCharge in %.
async function readSettings(read, registers) {
	const [ampHours] = await read(registers.capacity, 1);
	const [minCharge] = await read(registers.minCharge, 1);
	return {
		capacity: ampHours && registers.batteryVoltage ? ampHours * registers.batteryVoltage / 1000 : null,
		minCharge: minCharge <= 100 ? minCharge : null,
	};
}

// Resolves to:
// - soc: battery charge, %
// - power: battery power, W, negative while charging
// - voltages: V, one per grid phase
// - settings: see readSettings
// - serial, deviceType
// power, voltages and settings are null if the inverter type is unknown. Pass
// serial, deviceType and settings back on the next call to skip reading them again.
async function readInverter({ host, port, serial, unitId, deviceType, settings, socRegister, timeout }) {
	const socket = await connect(host, port, timeout);
	let sequence = 0;
	const request = (register, withSerial, count = 1) => exchange(socket, buildReadRequest({
		serial: withSerial, sequence: ++sequence, unitId, register, count,
	}), timeout);
	const read = async (register, count) => parseRegisters(await request(register, serial, count), count);

	try {
		if (!serial) {
			// A request with a wrong serial is refused, but the refusal
			// carries the logger's real serial in its header.
			serial = (await request(DEVICE_TYPE_REGISTER, 0)).readUInt32LE(7);
		}
		if (deviceType === undefined) {
			[deviceType] = await read(DEVICE_TYPE_REGISTER, 1);
		}
		const registers = REGISTERS_BY_DEVICE_TYPE[deviceType];
		const chargeRegister = socRegister || registers?.soc;
		if (!chargeRegister) {
			throw new Error(`Unknown inverter type ${deviceType}: set socRegister in the config`);
		}
		const [soc] = await read(chargeRegister, 1);
		if (soc > 100) {
			throw new Error(`Register ${chargeRegister} holds ${soc}, which is not a battery charge`);
		}
		if (!registers) {
			return { soc, power: null, voltages: null, settings: null, serial, deviceType };
		}
		const [rawPower] = await read(registers.power, 1);
		const power = (rawPower << 16 >> 16) * registers.powerUnit; // sign-extended
		const voltages = (await read(registers.voltage, registers.phases)).map(value => value / 10);
		settings ??= await readSettings(read, registers);
		return { soc, power, voltages, settings, serial, deviceType };
	} finally {
		socket.destroy();
	}
}

module.exports = { buildReadRequest, takeFrame, parseRegisters, readInverter, crc16, checksum };
