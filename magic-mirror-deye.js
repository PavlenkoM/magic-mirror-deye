const DEYE_MODULE_NAME = 'magic-mirror-deye';

// Seconds. Loggers are slow, so they should not be polled more often.
const DEYE_MIN_UPDATE_INTERVAL = 10;

const DEYE_DEFAULT_COLORS = {
	normal: '#4cd964',
	warning: '#ffc107',
	critical: '#ff5a4f',
};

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
		// Show the grid voltage of every phase under the bar: red outside
		// minVoltage..maxVoltage (V), yellow within voltageMargin of either
		// limit, green otherwise.
		showVoltage: true,
		minVoltage: 207,
		maxVoltage: 253,
		voltageMargin: 11,
		// Minutes an update may be overdue before the module is dimmed. 0 turns it off.
		staleAfter: 5,
		// Size of the module: 1.5 is one and a half times larger.
		scale: 1,
		// Any of { normal, warning, critical }, as CSS colours.
		colors: {},
		// Detected automatically; set them only if the detection fails.
		loggerSerial: null,
		socRegister: null,
		unitId: 1,
	},

	soc: null,
	voltages: null,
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
		this.requestReadings();
		this.requestTimer = setInterval(() => this.requestReadings(), this.getUpdateTimerInterval());
	},

	stop: function() {
		clearInterval(this.requestTimer);
	},

	getUpdateTimerInterval: function() {
		const requested = Number(this.config.updateInterval) || this.defaults.updateInterval;
		return Math.max(requested, DEYE_MIN_UPDATE_INTERVAL) * 1000;
	},

	requestReadings: function() {
		const { host, port, loggerSerial, socRegister, unitId } = this.config;
		this.sendSocketNotification('DEYE_GET_READINGS', {
			identifier: this.identifier, host, port, loggerSerial, socRegister, unitId,
		});
	},

	socketNotificationReceived: function(notification, payload) {
		if (payload?.identifier !== this.identifier) {
			return;
		}
		if (notification === 'DEYE_READINGS') {
			this.soc = payload.soc;
			this.voltages = payload.voltages;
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
		return staleAfter > 0 && now - this.updatedAt > this.getUpdateTimerInterval() + staleAfter * 60 * 1000;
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
		wrapper.className = 'deye';
		wrapper.style.setProperty('--deye-scale', Number(this.config.scale) || 1);
		for (const [level, color] of Object.entries({ ...DEYE_DEFAULT_COLORS, ...this.config.colors })) {
			wrapper.style.setProperty(`--deye-${level}`, color);
		}

		if (this.soc === null) {
			wrapper.classList.add('is-empty');
			wrapper.textContent = this.getMessage();
			return wrapper;
		}

		if (this.isStale()) {
			wrapper.classList.add('is-stale');
		}

		wrapper.appendChild(this.getBatteryRow());
		if (this.config.showVoltage && this.voltages) {
			wrapper.appendChild(this.getVoltageRow());
		}
		return wrapper;
	},

	getBatteryRow: function() {
		const row = document.createElement('div');
		row.className = `deye-battery is-${this.getLevel()}`;

		const bar = document.createElement('div');
		bar.className = 'deye-battery-bar';
		const fill = document.createElement('div');
		fill.className = 'deye-battery-fill';
		fill.style.width = `${this.soc}%`;
		bar.appendChild(fill);

		const value = document.createElement('div');
		value.className = 'deye-battery-value';
		value.textContent = `${this.soc}%`;

		row.append(bar, value);
		return row;
	},

	getVoltageLevel: function(voltage) {
		const { minVoltage, maxVoltage, voltageMargin } = this.config;
		// Volts left to the nearest limit; negative outside the range.
		const reserve = Math.min(voltage - minVoltage, maxVoltage - voltage);
		if (reserve < 0) {
			return 'critical';
		}
		return reserve < voltageMargin ? 'warning' : 'normal';
	},

	getVoltageRow: function() {
		const row = document.createElement('div');
		row.className = 'deye-voltage';
		for (const voltage of this.voltages) {
			const value = document.createElement('span');
			value.className = `deye-phase is-${this.getVoltageLevel(voltage)}`;
			value.textContent = Math.round(voltage);
			row.appendChild(value);
		}
		const unit = document.createElement('span');
		unit.textContent = this.translate('volt');
		row.appendChild(unit);
		return row;
	},
});
