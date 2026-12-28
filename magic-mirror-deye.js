const DEYE_MODULE_NAME = 'magic-mirror-deye';

// Seconds. Loggers are slow, so they should not be polled more often.
const DEYE_MIN_UPDATE_INTERVAL = 10;

// A grid phase below this voltage (V) is considered dead.
const DEYE_DEAD_PHASE = 50;

// The remaining time is based on the average of this many last power readings,
// so that a kettle does not make it jump.
const DEYE_POWER_SAMPLES = 5;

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
		// Show the battery power and the time until it is full or empty, whenever
		// the power exceeds idlePower (W).
		showPower: true,
		idlePower: 150,
		// Battery capacity (kWh) and the charge (%) at which the inverter stops
		// using the battery, for that time. null: as set in the inverter.
		batteryCapacity: null,
		minCharge: null,
		// Show a message for gridAlertTime seconds when the grid goes off or
		// comes back. Needs MagicMirror's alert module.
		gridAlerts: true,
		gridAlertTime: 15,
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
	power: null,
	settings: null,
	// Recent power readings since the battery entered its current state.
	powerSamples: [],
	// null until the first reading
	isGridOn: null,
	hasFailed: false,
	updatedAt: 0,
	requestTimer: null,

	getStyles: function() {
		return [
			'font-awesome.css',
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
		// Dims the module even if the server never answers.
		if (this.soc !== null && this.isStale()) {
			this.updateDom();
		}
	},

	socketNotificationReceived: function(notification, payload) {
		if (payload?.identifier !== this.identifier) {
			return;
		}
		if (notification === 'DEYE_READINGS') {
			const previousState = this.getBatteryState();
			this.soc = payload.soc;
			this.power = payload.power;
			this.voltages = payload.voltages;
			this.settings = payload.settings;
			this.updatedAt = Date.now();
			this.hasFailed = false;
			const earlierSamples = this.getBatteryState() === previousState ? this.powerSamples : [];
			this.powerSamples = [...earlierSamples, this.power].slice(-DEYE_POWER_SAMPLES);
			this.checkGrid();
			this.updateDom();
		} else if (notification === 'DEYE_ERROR') {
			this.hasFailed = true;
			this.updateDom();
		}
	},

	// Announces the grid going off or coming back since the previous reading.
	checkGrid: function() {
		if (!this.voltages) {
			return;
		}
		const wasOn = this.isGridOn;
		this.isGridOn = this.voltages.some(voltage => voltage >= DEYE_DEAD_PHASE);
		if (!this.config.gridAlerts || wasOn === null || wasOn === this.isGridOn) {
			return;
		}
		this.sendNotification('SHOW_ALERT', {
			type: 'notification',
			// The alert module dims titles; this one matters.
			title: `<span class="bright">${this.translate(this.isGridOn ? 'grid_on' : 'grid_off')}</span>`,
			message: this.translate('battery', { soc: this.soc }),
			timer: this.config.gridAlertTime * 1000,
		});
	},

	// 'charging', 'discharging', or 'idle' (also when unknown).
	getBatteryState: function() {
		if (this.power === null || Math.abs(this.power) <= this.config.idlePower) {
			return 'idle';
		}
		return this.power > 0 ? 'discharging' : 'charging';
	},

	// Hours at the recent average power until the battery is full, or until the
	// inverter stops using it; null if idle, already there, or unknown capacity.
	getHoursLeft: function() {
		const state = this.getBatteryState();
		const capacity = this.config.batteryCapacity ?? this.settings?.capacity;
		const minCharge = this.config.minCharge ?? this.settings?.minCharge ?? 0;
		const percentLeft = state === 'charging' ? 100 - this.soc : this.soc - minCharge;
		if (state === 'idle' || !capacity || percentLeft <= 0) {
			return null;
		}
		const power = this.powerSamples.reduce((sum, sample) => sum + sample, 0) / this.powerSamples.length;
		return percentLeft / 100 * capacity * 1000 / Math.abs(power);
	},

	formatNumber: function(value, digits) {
		return new Intl.NumberFormat(config.language, {
			minimumFractionDigits: digits, maximumFractionDigits: digits,
		}).format(value);
	},

	formatHours: function(hours) {
		if (hours < 1) {
			return this.translate('minutes', { value: Math.round(hours * 60) });
		}
		return this.translate('hours', { value: this.formatNumber(hours, hours < 9.95 ? 1 : 0) });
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
		if (this.config.showPower && this.getBatteryState() !== 'idle') {
			wrapper.appendChild(this.getPowerRow());
		}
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

	getPowerRow: function() {
		const isCharging = this.getBatteryState() === 'charging';
		const row = document.createElement('div');
		row.className = 'deye-power';

		const power = document.createElement('span');
		const arrow = document.createElement('i');
		arrow.className = `deye-arrow fas ${isCharging ? 'fa-arrow-up is-normal' : 'fa-arrow-down is-warning'}`;
		power.append(arrow, this.translate('kilowatt', { value: this.formatNumber(Math.abs(this.power) / 1000, 1) }));
		row.appendChild(power);

		const hoursLeft = this.getHoursLeft();
		if (hoursLeft !== null) {
			const time = document.createElement('span');
			time.textContent = this.formatHours(hoursLeft);
			row.appendChild(time);
		}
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
