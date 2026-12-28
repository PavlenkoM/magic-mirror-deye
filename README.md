# magic-mirror-deye

A [MagicMirror²](https://magicmirror.builders/) module for Deye hybrid inverters. It shows the battery charge and the grid voltage of every phase in two low rows, plus the battery power and the time until it is full or empty while the battery is in use. It also tells you when the grid goes off or comes back.

<img width="640" alt="The module in three states: idle, charging, and discharging during an outage" src="docs/screenshot.png">

- **Local:** the data comes straight from the inverter's data logger over your home network. No cloud, account or API key.
- **Read-only:** the module never writes anything to the inverter.
- **Little to set up:** the logger's IP address is the only required option.
- **No dependencies** to install.

## Requirements
- MagicMirror² 2.19 or newer (tested on 2.37).
- A Deye **hybrid** inverter with a data logger (the Wi-Fi or LAN stick) in the same network as the mirror. The logger must accept Solarman V5 connections on TCP port 8899.

| Inverter | Status |
| --- | --- |
| Three-phase, low-voltage battery | Tested on a real inverter |
| Three-phase, high-voltage battery | Should work, not tested |
| Single-phase | Should work, not tested |
| Other types | Only the battery charge, with `socRegister` set by hand |

The "power is out" and "power is back" messages need MagicMirror's built-in [alert](https://docs.magicmirror.builders/modules/alert.html) module, which the sample config includes.

## Installation
1. Clone the module into MagicMirror's `modules` folder:

   ```bash
   cd ~/MagicMirror/modules
   git clone https://github.com/PavlenkoM/magic-mirror-deye.git
   ```

2. Find the IP address of the data logger in your router's list of connected devices. Reserve this address in the router, so that it does not change.
3. Check the connection, with your address instead of the example one:

   ```bash
   cd magic-mirror-deye
   node check.js 192.168.1.50
   ```

   It prints the charge, the battery power and capacity, and the voltages. Compare them with the inverter's own screen. If it fails, see [Troubleshooting](#troubleshooting).
4. Add the module to the `modules` array in `config/config.js` and restart MagicMirror:

   ```javascript
   {
   	module: 'magic-mirror-deye',
   	position: 'top_right',
   	config: {
   		host: '192.168.1.50'
   	}
   },
   ```

To update the module later, run `git pull` in its folder and restart MagicMirror.

## Configuration

### Connection

| Option | Default | Description |
| --- | --- | --- |
| `host` | — | **Required.** IP address of the data logger |
| `updateInterval` | `60` | Seconds between reads, 10 at least |
| `port` | `8899` | TCP port of the data logger |
| `unitId` | `1` | Modbus address of the inverter. Change it only if you changed it on the inverter |
| `loggerSerial` | detected | Serial number of the data logger, printed on its label |
| `socRegister` | detected | Modbus register with the battery charge in percent |

### Battery

| Option | Default | Description |
| --- | --- | --- |
| `warningLevel` | `50` | The bar is yellow at this charge (%) and below |
| `criticalLevel` | `20` | The bar is red at this charge (%) and below |

### Battery power and time
While the battery is charging (arrow up) or discharging (arrow down), a row with the power and an approximate time appears: until the battery is full, or until the inverter stops using it. The time is based on the average power of the last five readings. Charging slows down near the end, so the last percent take longer than shown.

| Option | Default | Description |
| --- | --- | --- |
| `showPower` | `true` | Show this row |
| `idlePower` | `150` | Hide the row while the power (W) is not above this; inverters draw a little all the time |
| `batteryCapacity` | from the inverter | Capacity in kWh. The inverter stores it in Ah, which is converted for 51.2 V batteries. Set it for a high-voltage battery, or if `check.js` prints a wrong value |
| `minCharge` | from the inverter | Charge (%) at which the inverter stops using the battery |

### Grid messages

<img width="228" alt="The message: Power is out, Battery 87%" src="docs/grid-alert.png">

| Option | Default | Description |
| --- | --- | --- |
| `gridAlerts` | `true` | Show a message when all phases go off, and when the grid is back |
| `gridAlertTime` | `15` | Seconds the message stays on the screen |

The module notices a change at its next read, so with the default `updateInterval` a message can be up to a minute late. The mirror, the router and the data logger must stay powered during an outage.

### Grid voltage

| Option | Default | Description |
| --- | --- | --- |
| `showVoltage` | `true` | Show the voltage row |
| `minVoltage` | `207` | Below this voltage (V) the number is red. A missing phase shows `0` |
| `maxVoltage` | `253` | Above this voltage (V) the number is red |
| `voltageMargin` | `11` | Closer than this (V) to either limit the number is yellow, otherwise green |

The defaults are 230 V ± 10%.

### Appearance

| Option | Default | Description |
| --- | --- | --- |
| `scale` | `1` | Size of the module: `1.5` is one and a half times larger |
| `colors` | `{}` | CSS colours to replace: `normal` (`#4cd964`), `warning` (`#ffc107`), `critical` (`#ff5a4f`) |
| `staleAfter` | `5` | Minutes an update may be overdue before the module is dimmed; `0` turns dimming off |

The module takes the width of the widest module in its region. The texts are in English and Ukrainian and follow MagicMirror's `language`.

### Example with more options

```javascript
{
	module: 'magic-mirror-deye',
	position: 'bottom_right',
	config: {
		host: '192.168.1.50',
		updateInterval: 30,
		warningLevel: 40,
		criticalLevel: 15,
		minVoltage: 200,
		maxVoltage: 250,
		voltageMargin: 10,
		scale: 1.3,
		colors: { normal: '#7fdbff' }
	}
},
```

### Several inverters
Add the module once per inverter, each with its own `host`. Inverters behind one logger share the `host` and differ in `unitId`.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| `Deye: set host` | Add `host` to the module's `config` |
| `Deye: no connection` | Run `node check.js <logger IP>` on the mirror; the reason is also in MagicMirror's log |
| The module is dimmed | Updates are failing and the last known values are shown. Check that the logger is online |
| `Could not connect to …`, `ECONNREFUSED` | Check the IP address and that the mirror and the logger are in the same network (not in a guest one) |
| `The logger did not answer in time` | Try again in a minute: some loggers serve one connection at a time. If it repeats, set `loggerSerial` |
| `The logger did not return inverter data` | Check `loggerSerial` and `unitId`, or remove them to use the defaults |
| `Unknown inverter type …` | Set `socRegister` if you know it, and please [open an issue](https://github.com/PavlenkoM/magic-mirror-deye/issues) with the type number |

## How it works
MagicMirror's server side connects to the logger and sends Modbus "read holding registers" requests wrapped in the [Solarman V5 protocol](https://pysolarmanv5.readthedocs.io/en/stable/solarmanv5_protocol.html). The logger's serial number comes from its reply to a first request with serial 0. Register 0 holds the inverter type, which decides where the readings are:

| Inverter type (register 0) | Charge | Power | Capacity | Minimum charge | Grid voltage |
| --- | --- | --- | --- | --- | --- |
| `3`, single-phase | 184 | 190 | 204 | 217 | 150 |
| `5` and `6`, three-phase | 588 | 590 | 102 | 115 | 598–600 |

## Development
`npm test` runs the tests. They need neither MagicMirror nor an inverter.

| File | Purpose |
| --- | --- |
| `magic-mirror-deye.js`, `.css` | What the mirror shows |
| `node_helper.js` | Reads the inverter on request, only with the connection options from `config.js` |
| `solarman.js` | The protocol and the register map |
| `check.js` | Connection check from the command line |

## License
[MIT](LICENSE.md)
