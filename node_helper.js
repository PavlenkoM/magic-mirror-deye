/* Magic Mirror
 * Node Helper: magic-mirror-deye
 *
 * By PavlenkoM
 */

const NodeHelper = require("node_helper");
const Log = require("logger");
const { readInverter } = require("./solarman");

const MODULE_NAME = "magic-mirror-deye";
const DEFAULT_PORT = 8899;
const TIMEOUT = 8 * 1000;

module.exports = NodeHelper.create({
	// inverter key -> promise of the running read, shared by simultaneous requests
	pending: null,
	// inverter key -> { serial, deviceType } found on the last successful read
	detected: null,
	// "host:port" -> promise settled when the logger is free: loggers cope badly
	// with parallel connections, also when several inverters share one.
	queues: null,

	start: function() {
		this.pending = new Map();
		this.detected = new Map();
		this.queues = new Map();
	},

	socketNotificationReceived: async function(notification, payload) {
		if (notification !== 'DEYE_GET_READINGS') {
			return;
		}
		const { identifier, host, port } = payload;
		try {
			if (!this.isConfigured(host, port)) {
				throw new Error('this address is not in config.js');
			}
			const { soc, voltages } = await this.getReadings(payload);
			this.sendSocketNotification('DEYE_READINGS', { identifier, soc, voltages });
		} catch (e) {
			Log.error(`${MODULE_NAME}: reading ${host}:${port} failed: ${e.message}`);
			this.sendSocketNotification('DEYE_ERROR', { identifier });
		}
	},

	// The browser names the address to connect to, so only accept those from
	// config.js: otherwise any page client could probe the local network.
	isConfigured: function(host, port) {
		return (global.config?.modules || []).some(({ module, config }) => module === MODULE_NAME
			&& config?.host === host
			&& (config.port ?? DEFAULT_PORT) === port);
	},

	getReadings: function({ host, port, loggerSerial, unitId, socRegister }) {
		const logger = `${host}:${port}`;
		const key = [logger, loggerSerial, unitId, socRegister].join('|');
		if (this.pending.has(key)) {
			return this.pending.get(key);
		}

		const readNow = async () => {
			const known = this.detected.get(key) || {};
			// Forget it until this read succeeds: the logger may have been replaced.
			this.detected.delete(key);
			const { soc, voltages, serial, deviceType } = await this.readInverter({
				host,
				port,
				unitId,
				serial: Number(loggerSerial) || known.serial,
				deviceType: known.deviceType,
				socRegister,
				timeout: TIMEOUT,
			});
			this.detected.set(key, { serial, deviceType });
			return { soc, voltages };
		};
		const read = (this.queues.get(logger) || Promise.resolve())
			.then(readNow)
			.finally(() => this.pending.delete(key));
		this.queues.set(logger, read.catch(() => {}));
		this.pending.set(key, read);
		return read;
	},

	readInverter,
});
