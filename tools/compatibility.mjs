// Read only documented properties and service presence. No model identifiers,
// serials, ADB keys or network addresses are needed in the report.
export function inspectHardware(shell) {
  const get = (...args) => {
    try {
      return String(shell(...args) || '').trim();
    } catch {
      return '';
    }
  };
  const api = Number(get('getprop', 'ro.build.version.sdk')) || null;
  const abi = get('getprop', 'ro.product.cpu.abilist').split(',');
  const sdkOK = api !== null && api >= 26;
  const arm = abi.includes('armeabi-v7a');
  const stremio = get('pm', 'list', 'packages', 'com.stremio.one')
    .split(/\r?\n/)
    .includes('package:com.stremio.one');
  // Amazon's documented feature distinguishes Fire TV from other Android devices.
  // Keep the rest of the feature list and all device identifiers out of the report.
  const features = get('pm', 'list', 'features');
  const fireTV = /^feature:/m.test(features)
    ? /^feature:amazon\.hardware\.fire_tv(?:=\d+)?\s*$/m.test(features)
    : null;
  const types = ['ro.hdmi.device_type', 'ro.hdmi.cec_device_types'].flatMap((key) =>
    get('getprop', key)
      .toLowerCase()
      .split(/[,\s]+/),
  );
  const tv = types.includes('0') || types.includes('tv');
  const source = types.includes('4') || types.includes('playback_device') || types.includes('playback');
  const role = tv ? 'display' : source ? 'player' : 'unknown';
  const service = get('service', 'check', 'hdmi_control');
  const cec = /:\s*found$/i.test(service) ? 'present' : /not found/i.test(service) ? 'absent' : 'unknown';
  const enabled = get('settings', 'get', 'global', 'hdmi_control_enabled');
  const power = tv
    ? 'Use TV-native power or an external HDMI player'
    : cec === 'absent'
      ? 'No HDMI control service reported'
      : enabled === '0'
        ? 'CEC setting disabled'
        : role === 'player' && cec === 'present'
          ? 'Candidate only. Test wake and standby separately'
          : 'Unverified HDMI role or service';
  const host = !(sdkOK && arm)
    ? 'Requirements unmet or unknown'
    : !stremio
      ? 'Install Stremio for Android TV first'
      : fireTV
        ? 'Experimental Fire TV. Firmware may block local ADB even when APK installation works. See docs/compatibility.md#amazon-fire-tv.'
        : 'Candidate only. Local ADB and playback still need testing';
  return { api, armv7: arm, stremio, fireTV, localAdb: 'untested', role, cec, power, host };
}
