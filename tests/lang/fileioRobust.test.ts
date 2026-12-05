// Review 08 (M2, M3): Input files are read in chunks with a size cap, an Open that resolves after the end of the program is
// closed, and a new program first closes what an earlier run left open (fioReset), after that run's closeAll.
import { describe, expect, test } from 'vitest';
import { FileIO, MAX_READ_BYTES, READ_CHUNK } from '../../src/lang/fileio/fileIO';
import type { TypeSource } from '../../src/lang/fileio/binary';
import type { FileAccess, FileMode } from '../../src/lang/fileio/fsApi';
import { MemoryFs } from '../../src/lang/fileio/memoryFs';

const types = {} as TypeSource;
const err = (n: number) => expect.objectContaining({ number: n });

class LoggingFs extends MemoryFs {
  log: string[] = [];
  reads: number[] = [];
  override async fioRead(id: number, pos: number, len: number): Promise<Uint8Array> {
    this.reads.push(len);
    return super.fioRead(id, pos, Math.min(len, 64 * 1024 * 1024));
  }
  override async fioClose(id: number): Promise<void> { this.log.push(`close ${id}`); return super.fioClose(id); }
  override async fioReset(): Promise<void> { this.log.push('reset'); return super.fioReset(); }
}

describe('FileIO robustness', () => {
  test('sequential input preserves UTF-8 and the full Windows-1252 mapping', async () => {
    const fs = new LoggingFs();
    const header = [0x41, 0x0d, 0x0a];
    fs.writeFile('/app/legacy.txt', Uint8Array.from([
      ...header, ...Array.from({ length: 32 }, (_, i) => 0x80 + i), 0xe6, 0xff, 0x0a, 0x42,
    ]));
    fs.writeFile('/app/utf8.txt', Uint8Array.from([...header, 0xc3, 0xa6, 0xe2, 0x82, 0xac]));
    fs.writeFile('/app/bom.txt', Uint8Array.from([0xef, 0xbb, 0xbf, ...header, 0xff, 0x42]));
    const io = new FileIO(() => fs, '/app', types);
    await io.open('legacy.txt', 'input', '', 1);
    expect(io.lineInput(1)).toBe('A');
    expect(io.lineInput(1)).toBe('€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸæÿ');
    expect(io.lineInput(1)).toBe('B');
    await io.close([1]);
    await io.open('utf8.txt', 'input', '', 1);
    expect(io.lineInput(1)).toBe('A');
    expect(io.lineInput(1)).toBe('æ€');
    await io.close([1]);
    await io.open('bom.txt', 'input', '', 1);
    expect(io.lineInput(1)).toBe('A');
    expect(io.lineInput(1)).toBe('\ufffdB');
    await io.close([1]);
  });

  test('an opening Input reserves its number and path until the read finishes', async () => {
    const fs = new LoggingFs();
    fs.writeFile('/app/input.txt', 'original');
    fs.writeFile('/app/other.txt', 'preserve me');
    const io = new FileIO(() => fs, '/app', types);
    const read = fs.fioRead.bind(fs);
    let release!: () => void;
    let reading!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const started = new Promise<void>(r => { reading = r; });
    fs.fioRead = async (...args) => { reading(); await gate; return read(...args); };

    const pending = io.open('input.txt', 'input', '', 1);
    await started;
    try {
      await expect(io.open('other.txt', 'output', '', 1)).rejects.toEqual(err(55));
      await expect(io.open('input.txt', 'output', '', 2)).rejects.toEqual(err(55));
      expect(io.freeFile(0)).toBe(2);
      expect(fs.readFile('/app/other.txt')).toBe('preserve me');
    } finally {
      release();
      await pending;
      await io.closeAll();
    }
    expect(fs.openCount).toBe(0);
  });

  test('an output being closed keeps its path reserved while buffered writes finish', async () => {
    const fs = new LoggingFs();
    fs.mkdirs('/app');
    const io = new FileIO(() => fs, '/app', types);
    const write = fs.fioWrite.bind(fs);
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    fs.fioWrite = async (...args) => { await gate; return write(...args); };
    await io.open('output.txt', 'output', '', 1);
    io.writeText(1, 'last write', 10);
    const closing = io.close([1]);
    try {
      await expect(io.open('output.txt', 'output', '', 2)).rejects.toEqual(err(55));
    } finally {
      release();
      await closing;
      await io.closeAll();
    }
    expect(fs.readFile('/app/output.txt')).toBe('last write');
  });

  test('Dir returns sorted names, resets its cursor on a new search and reports exhaustion once', async () => {
    const fs = new LoggingFs();
    fs.writeFile('/app/z.txt', '');
    fs.writeFile('/app/a.txt', '');
    fs.writeFile('/app/b.bas', '');
    const io = new FileIO(() => fs, '/app', types);
    await expect(io.dir('*.txt', 0)).resolves.toBe('a.txt');
    await expect(io.dir('*.bas', 0)).resolves.toBe('b.bas');
    await expect(io.dir(undefined, 0)).resolves.toBe('');
    await expect(io.dir(undefined, 0)).rejects.toEqual(err(5));
    await expect(io.dir('*.txt', 0)).resolves.toBe('a.txt');
    await expect(io.dir(undefined, 0)).resolves.toBe('z.txt');
    await expect(io.dir(undefined, 0)).resolves.toBe('');
  });

  test('an Input file bigger than one chunk is read in chunks, none over READ_CHUNK', async () => {
    const fs = new LoggingFs();
    const n = READ_CHUNK * 2 + 5;
    const data = new Uint8Array(n).fill(0x41);
    data.set([0x0d, 0x0a], 3);
    fs.writeFile('/app/big.txt', data);
    const io = new FileIO(() => fs, '/app', types);
    await io.open('big.txt', 'input', '', 1);
    expect(fs.reads).toEqual([READ_CHUNK, READ_CHUNK, 5]);
    expect(io.lineInput(1)).toBe('AAA');
    expect(io.lineInput(1).length).toBe(n - 5);
    await io.close([1]);
  });

  test('an Input file over MAX_READ_BYTES is error 7, and its handle is closed', async () => {
    const fs = new LoggingFs();
    fs.writeFile('/app/a.txt', 'x');
    fs.fioOpen = async (path: string, mode: FileMode, access: FileAccess) => ({ ...(await MemoryFs.prototype.fioOpen.call(fs, path, mode, access)), len: MAX_READ_BYTES + 1 });
    const io = new FileIO(() => fs, '/app', types);
    await expect(io.open('a.txt', 'input', '', 1)).rejects.toEqual(err(7));
    expect(fs.reads).toEqual([]);
    expect(fs.openCount).toBe(0);
  });

  test('an Open still under way when the program ends is closed, not kept', async () => {
    const fs = new LoggingFs();
    fs.writeFile('/app/a.txt', 'x');
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const open = fs.fioOpen.bind(fs);
    fs.fioOpen = async (p, m, a) => { await gate; return open(p, m, a); };
    const io = new FileIO(() => fs, '/app', types);
    const pending = io.open('a.txt', 'output', '', 1);
    await new Promise(r => setTimeout(r, 0));
    await io.closeAll();
    release();
    await expect(pending).rejects.toEqual(err(52));
    await new Promise(r => setTimeout(r, 0));
    expect(fs.openCount).toBe(0);
    await expect(io.open('a.txt', 'output', '', 2)).rejects.toEqual(err(52));
  });

  test('a new program resets the backend files once, after the previous program has closed its files', async () => {
    const fs = new LoggingFs();
    fs.mkdirs('/app');
    const first = new FileIO(() => fs, '/app', types);
    await first.open('a.txt', 'output', '', 1);
    first.writeText(1, 'hello', 5);
    fs.log = [];
    // the earlier run ends; its close is still on its way when the next run opens a file
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const close = fs.fioClose.bind(fs);
    fs.fioClose = async id => { await gate; return close(id); };
    void first.closeAll();
    const second = new FileIO(() => fs, '/app', types);
    const opening = second.open('b.txt', 'output', '', 1);
    await new Promise(r => setTimeout(r, 0));
    expect(fs.log).toEqual([]);
    release();
    await opening;
    await second.open('c.txt', 'output', '', 2);
    expect(fs.log).toEqual(['close 1', 'reset']);
    expect(fs.readFile('/app/a.txt')).toBe('hello');
    await second.closeAll();
  });

  test('a restarted program waits for an old in-flight Open before truncating the same output', async () => {
    const fs = new LoggingFs();
    fs.mkdirs('/app');
    let opening!: () => void;
    let release!: () => void;
    const started = new Promise<void>(r => { opening = r; });
    const gate = new Promise<void>(r => { release = r; });
    const open = fs.fioOpen.bind(fs);
    fs.fioOpen = async (...args) => {
      if (!fs.log.includes('first open')) {
        fs.log.push('first open');
        opening();
        await gate;
      }
      return open(...args);
    };
    const first = new FileIO(() => fs, '/app', types);
    const old = expect(first.open('output.txt', 'output', '', 1)).rejects.toEqual(err(52));
    await started;
    await first.closeAll();
    const second = new FileIO(() => fs, '/app', types);
    const next = second.open('output.txt', 'output', '', 1);
    try {
      await new Promise(r => setTimeout(r, 0));
      expect(fs.log).toEqual(['reset', 'first open']);
    } finally {
      release();
      await old;
      await next;
      await second.closeAll();
    }
    expect(fs.log).toEqual(['reset', 'first open', 'close 1', 'reset', 'close 2']);
  });
});
