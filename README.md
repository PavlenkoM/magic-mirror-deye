# magic-mirror-deye

A [MagicMirror²](https://magicmirror.builders/) module that shows a Deye hybrid inverter in two low rows: the battery charge (a progress bar and the percentage) and the grid voltage of every phase.

The data is read straight from the inverter's data logger (the Wi-Fi/LAN stick) over the local network, without the Solarman or Deye cloud. The module only reads; it never writes anything to the inverter.

## Installation
1. Go to MagicMirror's `modules` folder and run `git clone https://github.com/PavlenkoM/magic-mirror-deye.git`. There are no dependencies to install.
2. Add the module to `config/config.js`:

````javascript
{
	module: 'magic-mirror-deye',
	position: 'top_right',
	config: {
		host: '192.168.1.50', // IP address of the data logger
	}
}
````

Reserve the logger's IP address in your router, so that it does not change.

## Configuration options

| Option | Default | Description |
| --- | --- | --- |
| `host` | — | **Required.** Local IP address of the data logger |
| `updateInterval` | `60` | Seconds between reads (10 at least) |
| `warningLevel` | `50` | The bar is yellow at this charge (%) and below |
| `criticalLevel` | `20` | The bar is red at this charge (%) and below |
| `showVoltage` | `true` | Show the grid voltage of every phase |
| `minVoltage`, `maxVoltage` | `207`, `253` | Voltages outside this range (V) are red, including `0` during an outage |
| `voltageMargin` | `11` | Voltages closer than this (V) to either limit are yellow, the rest are green |
| `staleAfter` | `5` | Minutes without fresh data after which the module is dimmed; `0` turns it off |
| `port` | `8899` | TCP port of the data logger |
| `loggerSerial` | detected | Serial number of the data logger |
| `socRegister` | detected | Modbus register with the battery charge: `588` on three-phase hybrids, `184` on single-phase ones |
| `unitId` | `1` | Modbus address of the inverter |

The bar takes the width of the other modules in the same region.

## Development
`node --test` runs the tests; they need neither MagicMirror nor an inverter.
