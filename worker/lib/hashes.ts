const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i += 1) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

/** 纯 JS 增量 MD5（Workers 的 Web Crypto 未提供标准 MD5）。 */
export class Md5 {
  private state = new Uint32Array([
    0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476,
  ]);
  private block = new Uint8Array(64);
  private blockLength = 0;
  private totalLength = 0;

  update(data: Uint8Array): void {
    this.totalLength += data.length;
    let offset = 0;

    if (this.blockLength > 0) {
      const need = 64 - this.blockLength;
      if (data.length < need) {
        this.block.set(data, this.blockLength);
        this.blockLength += data.length;
        return;
      }
      this.block.set(data.subarray(0, need), this.blockLength);
      this.processBlock(this.block, 0);
      this.blockLength = 0;
      offset = need;
    }

    while (offset + 64 <= data.length) {
      this.processBlock(data, offset);
      offset += 64;
    }

    if (offset < data.length) {
      this.block.set(data.subarray(offset), 0);
      this.blockLength = data.length - offset;
    }
  }

  digest(): Uint8Array {
    const totalBits = this.totalLength * 8;
    const low = totalBits >>> 0;
    const high = Math.floor(totalBits / 0x100000000) >>> 0;

    this.block[this.blockLength] = 0x80;
    this.blockLength += 1;
    if (this.blockLength > 56) {
      this.block.fill(0, this.blockLength);
      this.processBlock(this.block, 0);
      this.blockLength = 0;
    }
    this.block.fill(0, this.blockLength, 56);

    this.block[56] = low & 0xff;
    this.block[57] = (low >>> 8) & 0xff;
    this.block[58] = (low >>> 16) & 0xff;
    this.block[59] = (low >>> 24) & 0xff;
    this.block[60] = high & 0xff;
    this.block[61] = (high >>> 8) & 0xff;
    this.block[62] = (high >>> 16) & 0xff;
    this.block[63] = (high >>> 24) & 0xff;
    this.processBlock(this.block, 0);

    const output = new Uint8Array(16);
    for (let i = 0; i < 4; i += 1) {
      const word = this.state[i];
      output[i * 4] = word & 0xff;
      output[i * 4 + 1] = (word >>> 8) & 0xff;
      output[i * 4 + 2] = (word >>> 16) & 0xff;
      output[i * 4 + 3] = (word >>> 24) & 0xff;
    }
    return output;
  }

  private processBlock(data: Uint8Array, offset: number): void {
    const words = new Uint32Array(16);
    for (let i = 0; i < 16; i += 1) {
      const j = offset + i * 4;
      words[i] =
        (data[j] |
          (data[j + 1] << 8) |
          (data[j + 2] << 16) |
          (data[j + 3] << 24)) >>>
        0;
    }

    let a = this.state[0];
    let b = this.state[1];
    let c = this.state[2];
    let d = this.state[3];

    for (let i = 0; i < 64; i += 1) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const sum = (a + f + MD5_K[i] + words[g]) >>> 0;
      const rotated =
        ((sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i]))) >>> 0;
      const nextB = (b + rotated) >>> 0;
      a = d;
      d = c;
      c = b;
      b = nextB;
    }

    this.state[0] = (this.state[0] + a) >>> 0;
    this.state[1] = (this.state[1] + b) >>> 0;
    this.state[2] = (this.state[2] + c) >>> 0;
    this.state[3] = (this.state[3] + d) >>> 0;
  }
}

export type HashAlgorithm = 'md5' | 'sha1' | 'sha256';

export interface HashRequirements {
  md5: boolean;
  sha1: boolean;
  sha256: boolean;
}

export interface ComputedHashes {
  md5?: string;
  sha1?: string;
  sha256?: string;
}

export function bytesToHex(bytes: Uint8Array): string {
  let output = '';
  for (let i = 0; i < bytes.length; i += 1) {
    output += bytes[i].toString(16).padStart(2, '0');
  }
  return output;
}

export function normalizeHash(
  value: string | null | undefined,
): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  return text.length > 0 ? text : null;
}

export function isValidHash(value: string, algorithm: HashAlgorithm): boolean {
  const length = algorithm === 'md5' ? 32 : algorithm === 'sha1' ? 40 : 64;
  return value.length === length && /^[0-9a-f]+$/.test(value);
}

export function hashRequirementsFrom(expected: {
  md5?: string | null;
  sha1?: string | null;
  sha256?: string | null;
}): HashRequirements {
  return {
    md5: Boolean(expected.md5),
    sha1: Boolean(expected.sha1),
    sha256: Boolean(expected.sha256),
  };
}

export function hasAnyHash(hash: HashRequirements): boolean {
  return hash.md5 || hash.sha1 || hash.sha256;
}

async function subtleHex(
  algorithm: 'SHA-1' | 'SHA-256',
  data: Uint8Array,
): Promise<string> {
  const digest = await crypto.subtle.digest(algorithm, data);
  return bytesToHex(new Uint8Array(digest));
}

export async function hashBuffer(
  data: Uint8Array,
  need: HashRequirements,
): Promise<ComputedHashes> {
  const result: ComputedHashes = {};
  const jobs: Promise<void>[] = [];

  if (need.md5) {
    const md5 = new Md5();
    md5.update(data);
    result.md5 = bytesToHex(md5.digest());
  }
  if (need.sha1) {
    jobs.push(
      subtleHex('SHA-1', data).then((hex) => {
        result.sha1 = hex;
      }),
    );
  }
  if (need.sha256) {
    jobs.push(
      subtleHex('SHA-256', data).then((hex) => {
        result.sha256 = hex;
      }),
    );
  }
  await Promise.all(jobs);
  return result;
}

export async function hashStream(
  stream: ReadableStream<Uint8Array>,
  need: HashRequirements,
): Promise<ComputedHashes> {
  const md5 = need.md5 ? new Md5() : null;
  const sha1Stream = need.sha1 ? new crypto.DigestStream('SHA-1') : null;
  const sha256Stream = need.sha256 ? new crypto.DigestStream('SHA-256') : null;
  const sha1Writer = sha1Stream?.getWriter();
  const sha256Writer = sha256Stream?.getWriter();
  const reader = stream.getReader();

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const chunk = new Uint8Array(
        value.buffer,
        value.byteOffset,
        value.byteLength,
      );
      md5?.update(chunk);
      // 两个流各自异步写入，等待完成以保证背压。
      if (sha1Writer) await sha1Writer.write(chunk);
      if (sha256Writer) await sha256Writer.write(chunk);
    }
  } finally {
    reader.releaseLock();
  }

  if (sha1Writer) await sha1Writer.close();
  if (sha256Writer) await sha256Writer.close();

  const result: ComputedHashes = {};
  if (md5) result.md5 = bytesToHex(md5.digest());
  if (sha1Stream) {
    result.sha1 = bytesToHex(new Uint8Array(await sha1Stream.digest));
  }
  if (sha256Stream) {
    result.sha256 = bytesToHex(new Uint8Array(await sha256Stream.digest));
  }
  return result;
}

export async function verifyHashes(
  expected: { md5?: string | null; sha1?: string | null; sha256?: string | null },
  computed: ComputedHashes,
): Promise<HashAlgorithm[]> {
  const mismatches: HashAlgorithm[] = [];
  if (expected.md5 && expected.md5 !== computed.md5) mismatches.push('md5');
  if (expected.sha1 && expected.sha1 !== computed.sha1) mismatches.push('sha1');
  if (expected.sha256 && expected.sha256 !== computed.sha256) {
    mismatches.push('sha256');
  }
  return mismatches;
}
