import { mkdir } from 'node:fs/promises';
import { open, type FileHandle } from 'node:fs/promises';
import { dirname } from 'node:path';

const HEADER_SIZE = 44;
const SAMPLE_RATE = 16_000;
const NUM_CHANNELS = 1;
const BITS_PER_SAMPLE = 16;
const BYTE_RATE = (SAMPLE_RATE * NUM_CHANNELS * BITS_PER_SAMPLE) / 8;
const BLOCK_ALIGN = (NUM_CHANNELS * BITS_PER_SAMPLE) / 8;

export class WavFileWriter {
  private handle: FileHandle | null;
  private dataBytesWritten = 0;
  private closed = false;

  private constructor(handle: FileHandle, readonly filePath: string) {
    this.handle = handle;
  }

  static async open(filePath: string): Promise<WavFileWriter> {
    await mkdir(dirname(filePath), { recursive: true });
    const handle = await open(filePath, 'w+');
    // Reserve the header. We patch it on close once we know the final data size.
    await handle.write(Buffer.alloc(HEADER_SIZE), 0, HEADER_SIZE, 0);
    return new WavFileWriter(handle, filePath);
  }

  async write(chunk: Buffer): Promise<void> {
    if (this.closed || !this.handle) {
      throw new Error('WavFileWriter: write after close');
    }
    await this.handle.write(chunk, 0, chunk.byteLength, HEADER_SIZE + this.dataBytesWritten);
    this.dataBytesWritten += chunk.byteLength;
  }

  async close(): Promise<void> {
    if (this.closed || !this.handle) return;
    const header = buildWavHeader(this.dataBytesWritten);
    await this.handle.write(header, 0, HEADER_SIZE, 0);
    await this.handle.close();
    this.handle = null;
    this.closed = true;
  }

  get bytes(): number {
    return this.dataBytesWritten;
  }
}

function buildWavHeader(dataSize: number): Buffer {
  const header = Buffer.alloc(HEADER_SIZE);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(NUM_CHANNELS, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(BYTE_RATE, 28);
  header.writeUInt16LE(BLOCK_ALIGN, 32);
  header.writeUInt16LE(BITS_PER_SAMPLE, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return header;
}
