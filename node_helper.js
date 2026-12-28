/* Magic Mirror
 * Node Helper: magic-mirror-deye
 *
 * By PavlenkoM
 */

const NodeHelper = require("node_helper");
const Log = require("logger");
const { readInverter } = require("./solarman");

const MODULE_NAME = "magic-mirror-deye";
// Connection options and their defaults; keep in step with magic-mirror-deye.js.
const CONNECTION_DEFAULTS = { host: null, port: 8899, unitId: 1, loggerSerial: null, socRegister: null };
const TIMEOUT = 8 * 1000;

module.exports = NodeHelper.create({
	// inverter key -> promise of the running read, shared by simultaneous requests
	pending: null,
	// inverter key -> { serial, deviceType, settings } found on the last successful read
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
		const { identifier, host, port } = payload || {};
		if (!this.isConfigured(payload)) {
			// The values are not logged: they can be anything a page client sends.
			Log.error(`${MODULE_NAME}: refused connection options that are not in config.js`);
			this.sendSocketNotification('DEYE_ERROR', { identifier });
			return;
		}
		try {
			const readings = await this.getReadings(payload);
			this.sendSocketNotification('DEYE_READINGS', { identifier, ...readings });
		} catch (e) {
			Log.error(`${MODULE_NAME}: reading ${host}:${port} failed: ${e.message}`);
			this.sendSocketNotification('DEYE_ERROR', { identifier });
		}
	},

	// The browser names what to connect to, so only accept the exact options of a
	// module in config.js: otherwise any page client could probe the local
	// network or flood the logger with made-up variants.
	isConfigured: function(payload) {
		return (global.config?.modules || []).some(({ module, config }) => {
			const expected = { ...CONNECTION_DEFAULTS, ...config };
			return module === MODULE_NAME
				&& Object.keys(CONNECTION_DEFAULTS).every(option => payload?.[option] === expected[option]);
		});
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
			const { soc, power, voltages, settings, serial, deviceType } = await this.readInverter({
				host,
				port,
				unitId,
				serial: Number(loggerSerial) || known.serial,
				deviceType: known.deviceType,
				settings: known.settings,
				socRegister,
				timeout: TIMEOUT,
			});
			this.detected.set(key, { serial, deviceType, settings });
			return { soc, power, voltages, settings };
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
