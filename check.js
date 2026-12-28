#!/usr/bin/env node
'use strict';

// Checks the connection to an inverter without MagicMirror:
//   node check.js <logger IP> [port] [unitId]

const { readInverter } = require('./solarman');

const [host, port = 8899, unitId = 1] = process.argv.slice(2);

if (!host) {
	console.error('Usage: node check.js <logger IP> [port] [unitId]');
	process.exit(1);
}

readInverter({ host, port: Number(port), unitId: Number(unitId), timeout: 8000 }).then(
	({ soc, voltages, serial, deviceType }) => {
		console.log(`Logger serial:  ${serial}`);
		console.log(`Inverter type:  ${deviceType}`);
		console.log(`Battery charge: ${soc}%`);
		console.log(`Grid voltage:   ${voltages ? `${voltages.join(' / ')} V` : 'unknown for this inverter type'}`);
	},
	error => {
		console.error(`Failed: ${error.message}`);
		process.exit(1);
	}
);
