/**
 * Lightweight rotating time-window request integrity signing for Kiddwave client requests.
 * Uses Web Crypto API HMAC-SHA256 (with a deterministic JS fallback only if SubtleCrypto
 * is unavailable in non-secure contexts) paired with ±120s server verification.
 */

export const SIGNATURE_WINDOW_SECONDS = 120;

const CLIENT_TAG_BYTES = new Uint8Array([
  107, 119, 45, 118, 49, 45, 97, 56, 102, 52, 99, 50, 57, 49, 101, 53, 98, 48, 55, 100, 51, 51,
]);

const textEncoder = new TextEncoder();
let cachedCryptoKey: Promise<CryptoKey> | null = null;

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

// Pure-TS SHA-256 fallback only used when globalThis.crypto?.subtle is unavailable
function sha256BytesFallback(message: Uint8Array): Uint8Array {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = message.length * 8;
  const paddedLen = Math.ceil((message.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(message);
  padded[message.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i += 1) {
    outView.setUint32(i * 4, H[i], false);
  }
  return out;
}

function hmacSha256HexFallback(keyBytes: Uint8Array, msgBytes: Uint8Array): string {
  const blockSize = 64;
  const normKey = keyBytes.length > blockSize ? sha256BytesFallback(keyBytes) : keyBytes;
  const oPad = new Uint8Array(blockSize + 32);
  const iPad = new Uint8Array(blockSize + msgBytes.length);
  for (let i = 0; i < blockSize; i += 1) {
    const k = i < normKey.length ? normKey[i] : 0;
    oPad[i] = k ^ 0x5c;
    iPad[i] = k ^ 0x36;
  }
  iPad.set(msgBytes, blockSize);
  const inner = sha256BytesFallback(iPad);
  oPad.set(inner, blockSize);
  return bytesToHex(sha256BytesFallback(oPad));
}

async function getHmacKey(): Promise<CryptoKey | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  if (!cachedCryptoKey) {
    cachedCryptoKey = subtle.importKey(
      'raw',
      CLIENT_TAG_BYTES,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
  }
  try {
    return await cachedCryptoKey;
  } catch {
    cachedCryptoKey = null;
    return null;
  }
}

export function buildCanonicalPayload(
  timestampSeconds: string | number,
  path: string,
  paramValue: string
): string {
  return `${String(timestampSeconds).trim()}:${path.trim()}:${paramValue.trim()}`;
}

export async function computeRequestSignature(
  timestampSeconds: string | number,
  path: string,
  paramValue: string
): Promise<string> {
  const payload = buildCanonicalPayload(timestampSeconds, path, paramValue);
  const msgBytes = textEncoder.encode(payload);
  const key = await getHmacKey();
  if (key && globalThis.crypto?.subtle) {
    try {
      const sigBuffer = await globalThis.crypto.subtle.sign('HMAC', key, msgBytes);
      return bytesToHex(new Uint8Array(sigBuffer));
    } catch {
      // Fall back cleanly if SubtleCrypto rejects in a constrained context
    }
  }
  return hmacSha256HexFallback(CLIENT_TAG_BYTES, msgBytes);
}

export async function createSignedHeaders(
  path: string,
  paramValue: string,
  nowMs: number = Date.now()
): Promise<Record<string, string>> {
  const ts = String(Math.floor(nowMs / 1000));
  const sig = await computeRequestSignature(ts, path, paramValue);
  return {
    'X-KW-Timestamp': ts,
    'X-KW-Signature': sig,
  };
}

export async function buildSignedAudioUrl(
  videoId: string,
  nowMs: number = Date.now(),
  extraParams?: Record<string, string>
): Promise<string> {
  const cleanId = videoId.trim();
  const ts = String(Math.floor(nowMs / 1000));
  const sig = await computeRequestSignature(ts, '/api/audio', cleanId);
  const query = new URLSearchParams({
    v: cleanId,
    ts,
    sig,
  });
  if (extraParams) {
    for (const [k, v] of Object.entries(extraParams)) {
      if (k !== 'v' && k !== 'id' && k !== 'ts' && k !== 'sig' && k !== 'url' && v !== undefined) {
        query.set(k, String(v));
      }
    }
  }
  return `/api/audio?${query.toString()}`;
}
