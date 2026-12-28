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
	({ soc, power, voltages, settings, serial, deviceType }) => {
		const orUnknown = (value, text) => (value === null || value === undefined ? 'unknown for this inverter type' : text);
		console.log(`Logger serial:  ${serial}`);
		console.log(`Inverter type:  ${deviceType}`);
		console.log(`Battery charge: ${soc}%`);
		console.log(`Battery power:  ${orUnknown(power, `${Math.abs(power)} W ${power < 0 ? 'charging' : 'discharging'}`)}`);
		console.log(`Capacity:       ${orUnknown(settings?.capacity, `${settings?.capacity?.toFixed(1)} kWh`)}`);
		console.log(`Minimum charge: ${orUnknown(settings?.minCharge, `${settings?.minCharge}%`)}`);
		console.log(`Grid voltage:   ${orUnknown(voltages, `${voltages?.join(' / ')} V`)}`);
	},
	error => {
		console.error(`Failed: ${error.message}`);
		process.exit(1);
	}
);
