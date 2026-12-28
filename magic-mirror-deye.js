const DEYE_MODULE_NAME = 'magic-mirror-deye';

// Seconds. Loggers are slow, so they should not be polled more often.
const DEYE_MIN_UPDATE_INTERVAL = 10;

Module.register(DEYE_MODULE_NAME, {
	requiresVersion: "2.19.0",

	defaults: {
		// Local IP address of the inverter's data logger (Wi-Fi/LAN stick).
		host: null,
		port: 8899,
		// Seconds between reads.
		updateInterval: 60,
		// At or below these charge levels (%) the bar turns yellow / red.
		warningLevel: 50,
		criticalLevel: 20,
		// Minutes without fresh data after which the module is dimmed. 0 turns it off.
		staleAfter: 5,
		// Detected automatically; set them only if the detection fails.
		loggerSerial: null,
		socRegister: null,
		unitId: 1,
	},

	soc: null,
	hasFailed: false,
	updatedAt: 0,
	requestTimer: null,

	getStyles: function() {
		return [
			this.file(`${DEYE_MODULE_NAME}.css`)
		];
	},

	getTranslations: function() {
		return {
			en: 'translations/en.json',
			uk: 'translations/uk.json',
		};
	},

	start: function() {
		if (!this.config.host) {
			Log.error(`${DEYE_MODULE_NAME}: set host to the IP address of the data logger`);
			return;
		}
		this.requestBattery();
		this.requestTimer = setInterval(() => this.requestBattery(), this.getUpdateTimerInterval());
	},

	stop: function() {
		clearInterval(this.requestTimer);
	},

	getUpdateTimerInterval: function() {
		const requested = Number(this.config.updateInterval) || this.defaults.updateInterval;
		return Math.max(requested, DEYE_MIN_UPDATE_INTERVAL) * 1000;
	},

	requestBattery: function() {
		const { host, port, loggerSerial, socRegister, unitId } = this.config;
		this.sendSocketNotification('DEYE_GET_BATTERY', {
			identifier: this.identifier, host, port, loggerSerial, socRegister, unitId,
		});
	},

	socketNotificationReceived: function(notification, payload) {
		if (payload?.identifier !== this.identifier) {
			return;
		}
		if (notification === 'DEYE_BATTERY') {
			this.soc = payload.soc;
			this.updatedAt = Date.now();
			this.hasFailed = false;
			this.updateDom();
		} else if (notification === 'DEYE_ERROR') {
			this.hasFailed = true;
			this.updateDom();
		}
	},

	isStale: function(now = Date.now()) {
		const staleAfter = Number(this.config.staleAfter) || 0;
		return staleAfter > 0 && now - this.updatedAt > staleAfter * 60 * 1000;
	},

	getLevel: function() {
		if (this.soc <= this.config.criticalLevel) {
			return 'critical';
		}
		return this.soc <= this.config.warningLevel ? 'warning' : 'normal';
	},

	// Shown instead of the bar until the first reading arrives.
	getMessage: function() {
		if (!this.config.host) {
			return this.translate('no_host');
		}
		return this.translate(this.hasFailed ? 'no_connection' : 'loading');
	},

	getDom: function() {
		const wrapper = document.createElement('div');
		wrapper.className = 'deye-battery';

		if (this.soc === null) {
			wrapper.classList.add('is-empty');
			wrapper.textContent = this.getMessage();
			return wrapper;
		}

		wrapper.classList.add(`is-${this.getLevel()}`);
		if (this.isStale()) {
			wrapper.classList.add('is-stale');
		}

		const bar = document.createElement('div');
		bar.className = 'deye-battery-bar';
		const fill = document.createElement('div');
		fill.className = 'deye-battery-fill';
		fill.style.width = `${this.soc}%`;
		bar.appendChild(fill);

		const value = document.createElement('div');
		value.className = 'deye-battery-value';
		value.textContent = `${this.soc}%`;

		wrapper.append(bar, value);
		return wrapper;
	},
});
