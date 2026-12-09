// PBKDF2-HMAC-SHA256 in plain JavaScript.
//
// Why: Cloudflare's WebCrypto refuses PBKDF2 above 100,000 iterations ("iteration counts above
// 100000 are not supported"), but Dump derives keys with 310,000 (same as the app, which runs in
// browsers that allow it). Changing the count would orphan every existing sync space, so the
// connector computes the identical result itself. It runs inside a Durable Object (30 s CPU).
//
// Speed: each iteration is two SHA-256 compressions from precomputed HMAC pad states, with no
// allocations in the hot loop. Verified byte-for-byte against Node's crypto.pbkdf2Sync.

const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

/** One SHA-256 compression. H: Int32Array(8) updated in place; W: Int32Array(64) with W[0..15] set. */
function compress(H, W) {
  for (let t = 16; t < 64; t++) {
    const x = W[t - 15], y = W[t - 2];
    const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
    const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
    W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
  }
  let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
  for (let t = 0; t < 64; t++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[t] + W[t]) | 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
  H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
}

/** SHA-256 of `msg`, continuing from `state` that has already absorbed `prefixLen` bytes (a multiple of 64). */
function hashFrom(state, prefixLen, msg) {
  const H = Int32Array.from(state);
  const W = new Int32Array(64);
  const total = prefixLen + msg.length;
  const padded = new Uint8Array(Math.ceil((msg.length + 9) / 64) * 64);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const bits = total * 8;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor(bits / 0x100000000));
  dv.setUint32(padded.length - 4, bits >>> 0);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getInt32(off + i * 4);
    compress(H, W);
  }
  return H;
}

export function pbkdf2Sha256(password, salt, iterations, dkLen) {
  let key = password.length > 64 ? wordsToBytes(hashFrom(IV, 0, password)) : password;
  const block = new Uint8Array(64); block.set(key);
  const W = new Int32Array(64);
  const padState = xor => {
    const H = Int32Array.from(IV);
    for (let i = 0; i < 16; i++) {
      W[i] = ((block[i * 4] ^ xor) << 24) | ((block[i * 4 + 1] ^ xor) << 16) | ((block[i * 4 + 2] ^ xor) << 8) | (block[i * 4 + 3] ^ xor);
    }
    compress(H, W);
    return H;
  };
  const inner = padState(0x36), outer = padState(0x5c);

  const out = new Uint8Array(dkLen);
  const U = new Int32Array(8), T = new Int32Array(8), H = new Int32Array(8);
  const nBlocks = Math.ceil(dkLen / 32);
  for (let blk = 1; blk <= nBlocks; blk++) {
    // U1 = HMAC(P, salt || INT(blk))
    const msg = new Uint8Array(salt.length + 4);
    msg.set(salt); new DataView(msg.buffer).setUint32(salt.length, blk);
    const ih = hashFrom(inner, 64, msg);
    const oh = hashFrom(outer, 64, wordsToBytes(ih));
    U.set(oh); T.set(oh);
    // U_j = HMAC(P, U_{j-1}): one block each for the inner and outer hash (64 + 32 bytes = 768 bits).
    for (let j = 1; j < iterations; j++) {
      H.set(inner);
      for (let i = 0; i < 8; i++) W[i] = U[i];
      W[8] = 0x80000000 | 0; W[9] = 0; W[10] = 0; W[11] = 0; W[12] = 0; W[13] = 0; W[14] = 0; W[15] = 768;
      compress(H, W);
      U.set(outer);
      for (let i = 0; i < 8; i++) W[i] = H[i];
      W[8] = 0x80000000 | 0; W[9] = 0; W[10] = 0; W[11] = 0; W[12] = 0; W[13] = 0; W[14] = 0; W[15] = 768;
      compress(U, W);
      for (let i = 0; i < 8; i++) T[i] ^= U[i];
    }
    const bytes = wordsToBytes(T);
    out.set(bytes.subarray(0, Math.min(32, dkLen - (blk - 1) * 32)), (blk - 1) * 32);
  }
  return out;
}

function wordsToBytes(words) {
  const b = new Uint8Array(words.length * 4);
  for (let i = 0; i < words.length; i++) {
    b[i * 4] = words[i] >>> 24; b[i * 4 + 1] = words[i] >>> 16; b[i * 4 + 2] = words[i] >>> 8; b[i * 4 + 3] = words[i];
  }
  return b;
}
