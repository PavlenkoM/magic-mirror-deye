'use strict';

const net = require('net');
const { crc16, checksum } = require('../solarman');

const SERIAL = 1234567890;

function responseFrame(request, body, code = 0x1510) {
	const frame = Buffer.alloc(11 + 14 + body.length + 2);
	frame[0] = 0xa5;
	frame.writeUInt16LE(14 + body.length, 1);
	frame.writeUInt16LE(code, 3);
	frame[5] = request[5];
	frame[6] = 0x42; // the logger's own counter
	frame.writeUInt32LE(SERIAL, 7);
	body.copy(frame, 25);
	frame[frame.length - 2] = checksum(frame);
	frame[frame.length - 1] = 0x15;
	return frame;
}

function modbusBody(values) {
	const body = Buffer.alloc(3 + values.length * 2 + 2);
	body.set([1, 3, values.length * 2]);
	values.forEach((value, i) => body.writeUInt16BE(value, 3 + i * 2));
	body.writeUInt16LE(crc16(body.subarray(0, -2)), body.length - 2);
	return body;
}

// A logger on localhost serving the given { register: value } map. It refuses
// wrong serials like the real one, sends a heartbeat before every answer and
// splits answers into two TCP chunks. `requested` lists the registers read.
module.exports = async function startFakeLogger(registers) {
	const requested = [];
	const server = net.createServer(socket => {
		socket.on('error', () => {});
		socket.on('data', request => {
			const register = request.readUInt16BE(28);
			let answer;
			if (request.readUInt32LE(7) !== SERIAL) {
				answer = responseFrame(request, Buffer.from([6, 0]));
			} else {
				requested.push(register);
				answer = responseFrame(request, modbusBody(
					Array.from({ length: request.readUInt16BE(30) }, (_, i) => registers[register + i] || 0)
				));
			}
			socket.write(Buffer.concat([responseFrame(request, Buffer.from([0]), 0x4710), answer.subarray(0, 9)]));
			setTimeout(() => socket.write(answer.subarray(9)), 10);
		});
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	return { port: server.address().port, serial: SERIAL, requested, close: () => server.close() };
};
