// SPDX-License-Identifier: AGPL-3.0-only
// QR Model 2, version 4-M: 33 modules, two 32-byte data blocks and 18 parity bytes per block.
// This fixed size fits the public Release URL with room to spare.
const SIZE = 33;
const DATA_BLOCK_SIZE = 32;
const PARITY_SIZE = 18;
const DATA_CAPACITY = 2 * DATA_BLOCK_SIZE * 8;

function fieldProduct(a: number, b: number): number {
  let result = 0;
  while (b !== 0) {
    if (b & 1) result ^= a;
    a <<= 1;
    if (a & 0x100) a ^= 0x11d;
    b >>>= 1;
  }
  return result;
}

function parityBlock(data: number[]): number[] {
  // Build the Reed–Solomon generator with consecutive powers of the field generator (2).
  let generator = [1];
  let root = 1;
  for (let i = 0; i < PARITY_SIZE; i += 1) {
    const next = new Array<number>(generator.length + 1).fill(0);
    generator.forEach((coefficient, index) => {
      next[index] ^= coefficient;
      next[index + 1] ^= fieldProduct(coefficient, root);
    });
    generator = next;
    root = fieldProduct(root, 2);
  }

  const dividend = [...data, ...new Array<number>(PARITY_SIZE).fill(0)];
  for (let i = 0; i < data.length; i += 1) {
    const lead = dividend[i];
    for (let j = 1; j < generator.length; j += 1) {
      dividend[i + j] ^= fieldProduct(generator[j], lead);
    }
  }
  return dividend.slice(data.length);
}

function encodeCodewords(text: string): number[] {
  const bytes = new TextEncoder().encode(text);
  const utf8 = bytes.some((byte) => byte >= 0x80);
  const bits: number[] = [];
  const append = (value: number, width: number) => {
    for (let shift = width - 1; shift >= 0; shift -= 1) bits.push((value >>> shift) & 1);
  };
  if (bytes.length > (utf8 ? 61 : 62)) {
    throw new RangeError('Text exceeds the QR code byte capacity');
  }
  if (utf8) {
    append(0b0111, 4); // ECI mode
    append(26, 8);     // UTF-8 assignment
  }
  append(0b0100, 4); // Byte mode
  append(bytes.length, 8);
  bytes.forEach((byte) => append(byte, 8));
  append(0, Math.min(4, DATA_CAPACITY - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    data.push(bits.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0));
  }
  for (let i = 0; data.length < 2 * DATA_BLOCK_SIZE; i += 1) {
    data.push(i % 2 === 0 ? 0xec : 0x11);
  }

  const blocks = [data.slice(0, DATA_BLOCK_SIZE), data.slice(DATA_BLOCK_SIZE)];
  const parity = blocks.map(parityBlock);
  const interleave = ([first, second]: number[][]) => first.flatMap((byte, i) => [byte, second[i]]);
  return [...interleave(blocks), ...interleave(parity)];
}

/** Returns dark modules row by row. Reserve a four-module quiet zone when displaying it. */
export function generateQrCode(text: string): boolean[][] {
  const codewords = encodeCodewords(text);
  const grid = Array.from({ length: SIZE }, () => new Array<boolean | undefined>(SIZE));
  const set = (x: number, y: number, dark: boolean) => {
    if (x >= 0 && x < SIZE && y >= 0 && y < SIZE) grid[y][x] = dark;
  };

  // Finder patterns with separators, timing axes, and the version-4 alignment pattern.
  for (const [centerX, centerY] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) {
    for (let y = -4; y <= 4; y += 1) {
      for (let x = -4; x <= 4; x += 1) {
        const distance = Math.max(Math.abs(x), Math.abs(y));
        set(centerX + x, centerY + y, distance !== 2 && distance !== 4);
      }
    }
  }
  for (let i = 8; i < SIZE - 8; i += 1) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (let y = -2; y <= 2; y += 1) {
    for (let x = -2; x <= 2; x += 1) {
      set(26 + x, 26 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    }
  }

  // The two copies of the format word for error correction M and data mask 0.
  const format = (i: number) => Boolean((0x5412 >>> i) & 1);
  for (let i = 0; i < 6; i += 1) set(8, i, format(i));
  set(8, 7, format(6));
  set(8, 8, format(7));
  set(7, 8, format(8));
  for (let i = 9; i < 15; i += 1) set(14 - i, 8, format(i));
  for (let i = 0; i < 8; i += 1) set(SIZE - 1 - i, 8, format(i));
  for (let i = 8; i < 15; i += 1) set(8, SIZE - 15 + i, format(i));
  set(8, SIZE - 8, true);

  let bitIndex = 0;
  let upwards = true;
  for (let right = SIZE - 1; right > 0; right -= 2) {
    if (right === 6) right -= 1;
    for (let step = 0; step < SIZE; step += 1) {
      const y = upwards ? SIZE - 1 - step : step;
      for (let x = right; x >= right - 1; x -= 1) {
        if (grid[y][x] !== undefined) continue;
        const word = codewords[bitIndex >>> 3] ?? 0; // The seven remainder bits are zero.
        const bit = Boolean((word >>> (7 - (bitIndex % 8))) & 1);
        grid[y][x] = bit !== ((x + y) % 2 === 0);
        bitIndex += 1;
      }
    }
    upwards = !upwards;
  }

  return grid.map((row) => row.map((module) => module === true));
}
