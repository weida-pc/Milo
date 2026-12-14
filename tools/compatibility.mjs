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
      : 'Candidate only. Local ADB and playback still need testing';
  return { api, armv7: arm, stremio, role, cec, power, host };
}
