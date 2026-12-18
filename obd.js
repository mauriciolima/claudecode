/* OBD-II core: PID definitions, transports (USB/Serial, Bluetooth LE, Demo) and an ELM327 driver.
   Classic script (no modules) so index.html also opens straight from disk for demo mode. */
(function (global) {
  'use strict';

  // ---------- Unit conversion ----------
  const UNITS = {
    'km/h': { imperial: 'mph', conv: v => v * 0.621371 },
    '°C': { imperial: '°F', conv: v => v * 9 / 5 + 32 },
    'kPa': { imperial: 'psi', conv: v => v * 0.145038 },
    'L/h': { imperial: 'gal/h', conv: v => v * 0.264172 },
    'g/s': { imperial: 'lb/min', conv: v => v * 0.132277 },
  };

  function toDisplay(pidDef, value, system) {
    const u = UNITS[pidDef.unit];
    if (system === 'imperial' && u) return { value: u.conv(value), unit: u.imperial };
    return { value, unit: pidDef.unit };
  }
  function rangeToDisplay(pidDef, v, system) {
    return toDisplay(pidDef, v, system).value;
  }
  function rangeFromDisplay(pidDef, v, system) {
    const u = UNITS[pidDef.unit];
    if (system !== 'imperial' || !u) return v;
    // invert linear conversions numerically: conv(x) = a*x + b
    const b = u.conv(0), a = u.conv(1) - b;
    return (v - b) / a;
  }

  // ---------- PID table (mode 01) ----------
  // fast: polled every cycle; slow: polled every few cycles (temps, levels)
  const PIDS = {
    '0C': { name: 'Engine RPM', short: 'RPM', unit: 'rpm', min: 0, max: 8000, dec: 0, fast: true, bytes: 2, f: (a, b) => (256 * a + b) / 4 },
    '0D': { name: 'Vehicle speed', short: 'Speed', unit: 'km/h', min: 0, max: 240, dec: 0, fast: true, bytes: 1, f: a => a },
    '11': { name: 'Throttle position', short: 'Throttle', unit: '%', min: 0, max: 100, dec: 0, fast: true, bytes: 1, f: a => a * 100 / 255 },
    '04': { name: 'Engine load', short: 'Load', unit: '%', min: 0, max: 100, dec: 0, fast: true, bytes: 1, f: a => a * 100 / 255 },
    '0B': { name: 'Intake manifold pressure', short: 'MAP', unit: 'kPa', min: 0, max: 255, dec: 0, fast: true, bytes: 1, f: a => a },
    '10': { name: 'Mass air flow', short: 'MAF', unit: 'g/s', min: 0, max: 300, dec: 1, fast: true, bytes: 2, f: (a, b) => (256 * a + b) / 100 },
    '0E': { name: 'Timing advance', short: 'Timing', unit: '°', min: -64, max: 64, dec: 1, fast: true, bytes: 1, f: a => a / 2 - 64 },
    '05': { name: 'Coolant temperature', short: 'Coolant', unit: '°C', min: -40, max: 130, dec: 0, fast: false, bytes: 1, f: a => a - 40 },
    '0F': { name: 'Intake air temperature', short: 'Intake', unit: '°C', min: -40, max: 80, dec: 0, fast: false, bytes: 1, f: a => a - 40 },
    '5C': { name: 'Oil temperature', short: 'Oil', unit: '°C', min: -40, max: 150, dec: 0, fast: false, bytes: 1, f: a => a - 40 },
    '46': { name: 'Ambient air temperature', short: 'Ambient', unit: '°C', min: -40, max: 60, dec: 0, fast: false, bytes: 1, f: a => a - 40 },
    '2F': { name: 'Fuel level', short: 'Fuel', unit: '%', min: 0, max: 100, dec: 0, fast: false, bytes: 1, f: a => a * 100 / 255 },
    '5E': { name: 'Fuel rate', short: 'Fuel rate', unit: 'L/h', min: 0, max: 30, dec: 1, fast: true, bytes: 2, f: (a, b) => (256 * a + b) / 20 },
    '06': { name: 'Short term fuel trim B1', short: 'STFT', unit: '%', min: -25, max: 25, dec: 1, fast: true, bytes: 1, f: a => (a - 128) * 100 / 128 },
    '07': { name: 'Long term fuel trim B1', short: 'LTFT', unit: '%', min: -25, max: 25, dec: 1, fast: false, bytes: 1, f: a => (a - 128) * 100 / 128 },
    '33': { name: 'Barometric pressure', short: 'Baro', unit: 'kPa', min: 0, max: 120, dec: 0, fast: false, bytes: 1, f: a => a },
    '42': { name: 'Control module voltage', short: 'ECU V', unit: 'V', min: 10, max: 16, dec: 1, fast: false, bytes: 2, f: (a, b) => (256 * a + b) / 1000 },
    '1F': { name: 'Run time since start', short: 'Run time', unit: 's', min: 0, max: 7200, dec: 0, fast: false, bytes: 2, f: (a, b) => 256 * a + b },
    // Not a PID: the adapter's own battery reading (ATRV), works on every car
    'RV': { name: 'Battery voltage (adapter)', short: 'Battery', unit: 'V', min: 10, max: 16, dec: 1, fast: false, special: true },
  };

  // ---------- Transports ----------
  // Each transport exposes: connect(), write(str), close(), onData(cb), onClose(cb), label

  class SerialTransport {
    constructor(baudRate) { this.baudRate = baudRate || 38400; this.label = 'USB / Serial'; }
    async connect() {
      if (!('serial' in navigator)) throw new Error('Web Serial is not supported in this browser. Use Chrome or Edge on desktop.');
      this.port = await navigator.serial.requestPort();
      await this.port.open({ baudRate: this.baudRate });
      this.encoder = new TextEncoder();
      this.writer = this.port.writable.getWriter();
      this._readLoop();
    }
    async _readLoop() {
      const decoder = new TextDecoder();
      try {
        while (this.port.readable) {
          this.reader = this.port.readable.getReader();
          try {
            for (;;) {
              const { value, done } = await this.reader.read();
              if (done) break;
              this._data && this._data(decoder.decode(value, { stream: true }));
            }
          } finally { this.reader.releaseLock(); }
        }
      } catch (e) { /* port lost */ }
      this._close && this._close();
    }
    async write(s) { await this.writer.write(this.encoder.encode(s)); }
    async close() {
      try { this.reader && await this.reader.cancel(); } catch (e) {}
      try { this.writer && this.writer.releaseLock(); } catch (e) {}
      try { await this.port.close(); } catch (e) {}
    }
    onData(cb) { this._data = cb; }
    onClose(cb) { this._close = cb; }
  }

  // Common BLE OBD adapters use one of these UART-style services
  const BLE_SERVICES = [
    0xfff0, 0xffe0, 0xffe5, 0x18f0,
    'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Vgate iCar Pro BLE
    '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Microchip transparent UART
  ];

  class BleTransport {
    constructor() { this.label = 'Bluetooth LE'; }
    async connect() {
      if (!('bluetooth' in navigator)) throw new Error('Web Bluetooth is not supported in this browser. Use Chrome on Android, Windows, macOS or ChromeOS.');
      this.device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_SERVICES });
      this.device.addEventListener('gattserverdisconnected', () => this._close && this._close());
      const server = await this.device.gatt.connect();
      const services = await server.getPrimaryServices();
      for (const svc of services) {
        let chars;
        try { chars = await svc.getCharacteristics(); } catch (e) { continue; }
        const notify = chars.find(c => c.properties.notify || c.properties.indicate);
        const write = chars.find(c => c.properties.write || c.properties.writeWithoutResponse);
        if (notify && write) { this.rx = notify; this.tx = write; break; }
      }
      if (!this.rx) throw new Error('No serial-style service found on this Bluetooth device. Is it an ELM327 BLE adapter?');
      const decoder = new TextDecoder();
      this.rx.addEventListener('characteristicvaluechanged', ev => this._data && this._data(decoder.decode(ev.target.value)));
      await this.rx.startNotifications();
      this.encoder = new TextEncoder();
      this.label = 'Bluetooth LE · ' + (this.device.name || 'adapter');
    }
    async write(s) {
      const bytes = this.encoder.encode(s);
      for (let i = 0; i < bytes.length; i += 20) {
        const chunk = bytes.slice(i, i + 20);
        if (this.tx.properties.writeWithoutResponse) await this.tx.writeValueWithoutResponse(chunk);
        else await this.tx.writeValue(chunk);
      }
    }
    async close() { try { this.device.gatt.disconnect(); } catch (e) {} }
    onData(cb) { this._data = cb; }
    onClose(cb) { this._close = cb; }
  }

  // Simulated ELM327 + car, so the dashboard can be designed without sitting in the car
  class DemoTransport {
    constructor() { this.label = 'Demo (simulated car)'; this.t0 = performance.now(); this.dtcs = ['0133', '0420']; }
    async connect() {}
    _state() {
      const t = (performance.now() - this.t0) / 1000;
      const cycle = t % 40;                       // 40 s drive cycle: accelerate, cruise, brake, idle
      let speed;
      if (cycle < 12) speed = cycle * 9;
      else if (cycle < 26) speed = 108 + Math.sin(t) * 4;
      else if (cycle < 34) speed = 108 - (cycle - 26) * 13.5;
      else speed = 0;
      speed = Math.max(0, speed);
      const gear = speed < 1 ? 0 : Math.min(6, 1 + Math.floor(speed / 22));
      const accel = cycle < 12;
      const rpm = gear === 0 ? 780 + Math.sin(t * 3) * 25 : 1100 + (speed % 22) * 110 + (accel ? 900 : 0);
      const throttle = accel ? 55 + Math.sin(t * 2) * 10 : cycle < 26 ? 18 : 0;
      const coolant = Math.min(92, 25 + t * 1.5) + Math.sin(t / 5) * 1.5;
      return { t, speed, rpm, throttle, coolant, load: throttle * 0.9 + 15 };
    }
    _respond(cmd) {
      const c = cmd.trim().toUpperCase();
      const hx = n => Math.max(0, Math.min(255, Math.round(n))).toString(16).toUpperCase().padStart(2, '0');
      const two = n => { n = Math.max(0, Math.min(65535, Math.round(n))); return hx(n >> 8) + ' ' + hx(n & 255); };
      if (c === 'ATZ') return 'ELM327 v1.5';
      if (c === 'ATI') return 'ELM327 v1.5';
      if (c === 'ATRV') return (13.9 + Math.sin(performance.now() / 4000) * 0.2).toFixed(1) + 'V';
      if (c === 'ATDPN') return 'A6';
      if (c === 'ATDP') return 'AUTO, ISO 15765-4 (CAN 11/500)';
      if (c.startsWith('AT')) return 'OK';
      if (c === '0100') return '41 00 1E 3F 80 03';
      if (c === '0120') return '41 20 00 02 20 01';
      if (c === '0140') return '41 40 44 00 00 14';
      if (c === '03') {
        if (!this.dtcs.length) return '43 00';
        return '43 ' + hx(this.dtcs.length) + ' ' + this.dtcs.map(d => d.slice(0, 2) + ' ' + d.slice(2)).join(' ');
      }
      if (c === '04') { this.dtcs = []; return '44'; }
      const s = this._state();
      const pid = c.slice(2, 4);
      const map = {
        '0C': () => two(s.rpm * 4),
        '0D': () => hx(s.speed),
        '11': () => hx(s.throttle * 2.55),
        '04': () => hx(s.load * 2.55),
        '0B': () => hx(30 + s.throttle * 0.9),
        '10': () => two((2 + s.rpm / 300 + s.throttle / 3) * 100),
        '0E': () => hx((12 + Math.sin(s.t) * 4 + 64) * 2),
        '05': () => hx(s.coolant + 40),
        '0F': () => hx(28 + 40),
        '5C': () => hx(s.coolant - 4 + 40),
        '46': () => hx(21 + 40),
        '2F': () => hx((62 - s.t / 60) * 2.55),
        '5E': () => two((0.8 + s.throttle / 8) * 20),
        '06': () => hx(128 + Math.sin(s.t * 1.7) * 6),
        '07': () => hx(128 + 3),
        '33': () => hx(101),
        '42': () => two(13900 + Math.sin(s.t / 3) * 150),
        '1F': () => two(s.t),
      };
      if (c.startsWith('01') && map[pid]) return '41 ' + pid + ' ' + map[pid]();
      return 'NO DATA';
    }
    async write(s) {
      setTimeout(() => this._data && this._data(this._respond(s) + '\r\r>'), 15 + Math.random() * 20);
    }
    async close() { this._close && this._close(); }
    onData(cb) { this._data = cb; }
    onClose(cb) { this._close = cb; }
  }

  // ---------- ELM327 driver ----------
  class ELM327 {
    constructor(transport) {
      this.t = transport;
      this.buf = '';
      this.pending = null;
      this.queue = Promise.resolve();
      this.supported = new Set();
      this.isCan = true;
      transport.onData(s => this._onData(s));
    }
    _onData(s) {
      this.buf += s;
      const i = this.buf.indexOf('>');
      if (i >= 0 && this.pending) {
        const text = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        const p = this.pending; this.pending = null;
        clearTimeout(p.timer);
        p.resolve(text);
      }
    }
    // Commands are serialized, the ELM327 only handles one at a time
    cmd(command, timeout) {
      const run = () => new Promise((resolve, reject) => {
        this.buf = '';
        const timer = setTimeout(() => { this.pending = null; reject(new Error('Timeout: ' + command)); }, timeout || 2500);
        this.pending = { resolve, timer };
        this.t.write(command + '\r').catch(e => { clearTimeout(timer); this.pending = null; reject(e); });
      }).then(raw => raw.replace(/\r/g, '\n').split('\n').map(l => l.trim())
        .filter(l => l && l !== command && !/^SEARCHING/i.test(l)));
      const p = this.queue.then(run, run);
      this.queue = p.catch(() => {});
      return p;
    }
    async init(log) {
      log = log || (() => {});
      await this.cmd('ATZ', 4000).catch(() => {}); // reset; some clones are slow or silent
      for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', 'ATSP0']) {
        await this.cmd(c).catch(() => {});
      }
      log('Adapter ready, searching for the car protocol…');
      // First OBD request triggers the protocol search, can take several seconds
      let ok = false;
      for (const range of ['0100', '0120', '0140']) {
        try {
          const lines = await this.cmd(range, range === '0100' ? 12000 : 3000);
          const bytes = ELM327.payload(lines, '41' + range.slice(2));
          if (!bytes || bytes.length < 4) break;
          ok = true;
          const base = parseInt(range.slice(2), 16);
          const mask = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
          for (let bit = 0; bit < 32; bit++) {
            if (mask & (1 << (31 - bit))) this.supported.add((base + bit + 1).toString(16).toUpperCase().padStart(2, '0'));
          }
          if (!(mask & 1)) break; // next range not supported
        } catch (e) { break; }
      }
      if (!ok) throw new Error('No response from the car. Turn the ignition ON (engine running is best) and try again.');
      try {
        const dpn = (await this.cmd('ATDPN')).join('');
        const n = parseInt(dpn.replace('A', ''), 16);
        this.isCan = n >= 6;
        this.protocol = (await this.cmd('ATDP')).join(' ');
      } catch (e) {}
      log('Connected · ' + (this.protocol || 'protocol detected'));
    }
    // Find the data bytes after a response header like "410C" in possibly multi-ECU output
    static payload(lines, header) {
      for (const line of lines) {
        const hex = line.replace(/^[0-9A-F]:/i, '').replace(/[^0-9A-F]/gi, '').toUpperCase();
        const i = hex.indexOf(header);
        if (i >= 0 && i % 2 === 0) {
          const rest = hex.slice(i + header.length);
          const out = [];
          for (let j = 0; j + 1 < rest.length; j += 2) out.push(parseInt(rest.substr(j, 2), 16));
          return out;
        }
      }
      return null;
    }
    async read(pid) {
      const def = PIDS[pid];
      if (def.special) {
        const lines = await this.cmd('ATRV');
        const v = parseFloat((lines[0] || '').replace(/[^0-9.]/g, ''));
        return isNaN(v) ? null : v;
      }
      const lines = await this.cmd('01' + pid);
      if (lines.some(l => /NO DATA|ERROR|UNABLE|STOPPED/i.test(l))) return null;
      const b = ELM327.payload(lines, '41' + pid);
      if (!b || b.length < def.bytes) return null;
      return def.f(b[0], b[1]);
    }
    async readDTCs() {
      const lines = await this.cmd('03', 5000);
      if (lines.some(l => /NO DATA/i.test(l))) return [];
      const decode = code => {
        const first = parseInt(code[0], 16);
        return 'PCBU'[first >> 2] + (first & 3) + code.slice(1);
      };
      const codes = [];
      if (this.isCan) {
        // Join multi-frame CAN responses: drop the byte-count line and "0:" frame prefixes
        const joined = lines.filter(l => !/^[0-9A-F]{3}$/i.test(l.replace(/\s/g, '')))
          .map(l => l.replace(/^[0-9A-F]:/i, '').replace(/[^0-9A-F]/gi, '')).join('').toUpperCase();
        const i = joined.indexOf('43');
        if (i >= 0) {
          const count = parseInt(joined.substr(i + 2, 2), 16) || 0;
          for (let k = 0, p = i + 4; k < count && p + 3 < joined.length; k++, p += 4) {
            const code = joined.substr(p, 4);
            if (code !== '0000') codes.push(decode(code));
          }
        }
      } else {
        // Older protocols: one "43" line per 3 codes
        for (const l of lines) {
          const hex = l.replace(/[^0-9A-F]/gi, '').toUpperCase();
          if (!hex.startsWith('43')) continue;
          for (let p = 2; p + 3 < hex.length && p < 14; p += 4) {
            const code = hex.substr(p, 4);
            if (code !== '0000') codes.push(decode(code));
          }
        }
      }
      return [...new Set(codes)];
    }
    async clearDTCs() {
      const lines = await this.cmd('04', 5000);
      return lines.some(l => /44/.test(l.replace(/\s/g, '')));
    }
    close() { return this.t.close(); }
  }

  global.OBD = { PIDS, UNITS, toDisplay, rangeToDisplay, rangeFromDisplay, SerialTransport, BleTransport, DemoTransport, ELM327 };
})(window);
