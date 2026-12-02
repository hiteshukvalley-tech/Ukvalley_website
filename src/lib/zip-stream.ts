import type { Writable } from "node:stream";

// A small streaming .zip writer for the file backups (Settings → File storage → Download a backup),
// GrowthValley's utils/zipStream.js. Files are stored as they are (no compression: PDFs, Word files
// and videos are compressed already) and written one after the other to the response, so a backup of
// hundreds of MB never sits in memory. No extra package. Limits of the plain zip format: under 4 GB
// in total and 65,535 files, which the callers check before starting (file-backup.ts).

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 of `buf`, continuing from `crc` (pass the previous result to add more data). */
export function crc32(buf: Uint8Array, crc = 0): number {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export const ZIP_MAX_BYTES = 0xffffffff - 64 * 1024 * 1024; // a little room for the headers
export const ZIP_MAX_FILES = 0xffff;

const dosTime = (d: Date | string | number) => {
  const date = new Date(d);
  const y = Math.max(1980, date.getFullYear());
  return {
    time: ((date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)) & 0xffff,
    date: (((y - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff,
  };
};

/**
 * Waits until `stream` can take more data, or until it is closed (the browser cancelled the
 * download): waiting for 'drain' alone would wait forever and keep the request in memory.
 */
export const waitDrain = (stream: Writable) =>
  new Promise<void>((resolve) => {
    if (stream.destroyed || stream.writableEnded) return resolve();
    const done = () => {
      stream.off("drain", done);
      stream.off("close", done);
      stream.off("error", done);
      resolve();
    };
    stream.on("drain", done);
    stream.on("close", done);
    stream.on("error", done);
  });

export type ZipChunks = () => AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
export type PartialError = Error & { partial?: boolean };

/**
 * Writes a zip to `out`. add(name, chunks, { date }) where `chunks` returns an (async) iterable of
 * buffers; it is called twice (first for the size and CRC, then for the data), so large files are
 * never held in memory. finish() writes the index.
 */
export function zipWriter(out: Writable) {
  let offset = 0;
  const entries: { nameBuf: Buffer; crc: number; size: number; time: number; day: number; at: number }[] = [];
  const write = async (buf: Uint8Array) => {
    if (out.destroyed) throw new Error("Download cancelled");
    offset += buf.length;
    if (!out.write(buf)) await waitDrain(out);
    if (out.destroyed) throw new Error("Download cancelled");
  };
  const add = async (name: string, chunks: ZipChunks, { date = new Date() }: { date?: Date | string | number } = {}) => {
    if (entries.length >= ZIP_MAX_FILES) throw new Error("Too many files for one zip");
    let size = 0;
    let crc = 0;
    for await (const c of chunks()) {
      size += c.length;
      crc = crc32(c, crc);
    }
    if (offset + size > ZIP_MAX_BYTES) throw new Error("The backup is too large for one zip");
    const nameBuf = Buffer.from(String(name), "utf8");
    const { time, date: day } = dosTime(date);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4); // version needed
    header.writeUInt16LE(0x0800, 6); // UTF-8 names
    header.writeUInt16LE(0, 8); // stored
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(day, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(size, 18);
    header.writeUInt32LE(size, 22);
    header.writeUInt16LE(nameBuf.length, 26);
    header.writeUInt16LE(0, 28);
    const at = offset;
    await write(header);
    await write(nameBuf);
    let written = 0;
    try {
      for await (const c of chunks()) {
        written += c.length;
        await write(c);
      }
    } catch (err) {
      // Part of this file is already in the zip: it can't be skipped any more.
      const e = (err instanceof Error ? err : new Error(String(err))) as PartialError;
      e.partial = true;
      throw e;
    }
    // The file changed between the two reads (should not happen): the zip would be broken.
    if (written !== size) throw Object.assign(new Error(`${name} changed while it was being added`), { partial: true });
    entries.push({ nameBuf, crc, size, time, day, at });
  };
  const finish = async () => {
    const start = offset;
    for (const e of entries) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(20, 4); // made by
      h.writeUInt16LE(20, 6); // needed
      h.writeUInt16LE(0x0800, 8);
      h.writeUInt16LE(0, 10);
      h.writeUInt16LE(e.time, 12);
      h.writeUInt16LE(e.day, 14);
      h.writeUInt32LE(e.crc, 16);
      h.writeUInt32LE(e.size, 20);
      h.writeUInt32LE(e.size, 24);
      h.writeUInt16LE(e.nameBuf.length, 28);
      h.writeUInt32LE(e.at, 42);
      await write(h);
      await write(e.nameBuf);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(offset - start, 12);
    end.writeUInt32LE(start, 16);
    await write(end);
  };
  return { add, finish, bytes: () => offset, count: () => entries.length };
}
