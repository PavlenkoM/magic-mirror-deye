/* Magic Mirror
 * Node Helper: magic-mirror-deye
 *
 * By PavlenkoM
 */

const NodeHelper = require("node_helper");
const Log = require("logger");
const { readInverter } = require("./solarman");

const TIMEOUT = 8 * 1000;

module.exports = NodeHelper.create({
	// "host:port" -> promise of the running read. Loggers cope badly with
	// parallel connections, so simultaneous requests share one.
	pending: null,
	// "host:port" -> { serial, deviceType } found on the first successful read
	detected: null,

	start: function() {
		this.pending = new Map();
		this.detected = new Map();
	},

	socketNotificationReceived: async function(notification, payload) {
		if (notification !== 'DEYE_GET_READINGS') {
			return;
		}
		const { identifier, host, port } = payload;
		try {
			const { soc, voltages } = await this.getReadings(payload);
			this.sendSocketNotification('DEYE_READINGS', { identifier, soc, voltages });
		} catch (e) {
			Log.error(`magic-mirror-deye: reading ${host}:${port} failed: ${e.message}`);
			this.sendSocketNotification('DEYE_ERROR', { identifier });
		}
	},

	getReadings: function({ host, port, loggerSerial, unitId, socRegister }) {
		const key = `${host}:${port}`;
		if (!this.pending.has(key)) {
			const known = this.detected.get(key) || {};
			const read = this.readInverter({
				host,
				port,
				unitId,
				serial: Number(loggerSerial) || known.serial,
				deviceType: known.deviceType,
				socRegister,
				timeout: TIMEOUT,
			}).then(result => {
				this.detected.set(key, { serial: result.serial, deviceType: result.deviceType });
				return result;
			}, error => {
				// The logger may have been replaced: detect it again next time.
				this.detected.delete(key);
				throw error;
			}).finally(() => this.pending.delete(key));
			this.pending.set(key, read);
		}
		return this.pending.get(key);
	},

	readInverter,
});
