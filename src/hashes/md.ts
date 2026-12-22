// src/hashes/md.ts

/**
 * A message as the 64-byte blocks that SHA-1, SHA-256 and RIPEMD-160 compress: the whole blocks,
 * read from the message where it is, and then its last 0..63 bytes with the padding (0x80, zeros,
 * length in bits as 64 bits) in one or two blocks of their own. The message is not copied.
 */
export function paddedBlocks(msg: Uint8Array, littleEndian: boolean): [DataView, DataView] {
  const rest = msg.length % 64;
  const whole = msg.length - rest;
  const tail = new Uint8Array(rest + 9 <= 64 ? 64 : 128);
  tail.set(msg.subarray(whole), 0);
  tail[rest] = 0x80;
  const view = new DataView(tail.buffer);
  const bits = msg.length * 8;
  const low = bits >>> 0;
  const high = Math.floor(bits / 2 ** 32);
  view.setUint32(tail.length - 8, littleEndian ? low : high, littleEndian);
  view.setUint32(tail.length - 4, littleEndian ? high : low, littleEndian);
  return [new DataView(msg.buffer, msg.byteOffset, whole), view];
}
