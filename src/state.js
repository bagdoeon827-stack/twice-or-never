// The whole input lives in the URL hash, so a link reproduces a result.
// The hash never leaves the browser: it is not sent to the server.

const KEYS = { schedulerId: 's', zoneId: 'z', clock: 'c', period: 'p', userColumn: 'u', text: 't' };

function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(encoded) {
  const padded = encoded.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

/** @param {{schedulerId:string, zoneId:string, clock:string, period:string, userColumn:boolean, text:string}} state */
export function encodeState(state) {
  const params = new URLSearchParams();
  params.set(KEYS.schedulerId, state.schedulerId);
  params.set(KEYS.zoneId, state.zoneId);
  params.set(KEYS.clock, state.clock);
  params.set(KEYS.period, state.period);
  params.set(KEYS.userColumn, state.userColumn ? '1' : '0');
  params.set(KEYS.text, toBase64Url(state.text));
  return params.toString();
}

/** Returns the fields present in the hash; missing or broken ones are left out. */
export function decodeState(hash) {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const state = {};
  for (const [field, key] of Object.entries(KEYS)) {
    const value = params.get(key);
    if (value === null) continue;
    if (field === 'userColumn') state[field] = value === '1';
    else if (field === 'text') {
      try {
        state[field] = fromBase64Url(value);
      } catch {
        // A damaged link: fall back to the default text.
      }
    } else state[field] = value;
  }
  return state;
}
