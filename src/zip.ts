import { crc32, deflateRawSync } from "node:zlib"

export type Entry = { name: string; bytes: Buffer; changed: Date }

/** A zip file, which any computer can open. Enough for notes: up to 65,535 files and 4 GB. */
export function zip(entries: Entry[]): Buffer {
  if (entries.length > 0xffff) throw new Error("That is too many files for one zip.")
  const parts: Buffer[] = [], list: Buffer[] = []
  let at = 0
  for (const { name, bytes, changed } of entries) {
    const path = Buffer.from(name), packed = deflateRawSync(bytes), year = Math.min(Math.max(changed.getFullYear(), 1980), 2107)
    const about = Buffer.alloc(26)
    about.writeUInt16LE(20, 0)
    about.writeUInt16LE(0x800, 2) // The names are in UTF-8.
    about.writeUInt16LE(8, 4)
    about.writeUInt16LE(changed.getHours() << 11 | changed.getMinutes() << 5 | changed.getSeconds() >> 1, 6)
    about.writeUInt16LE(year - 1980 << 9 | changed.getMonth() + 1 << 5 | changed.getDate(), 8)
    about.writeUInt32LE(crc32(bytes), 10)
    about.writeUInt32LE(packed.length, 14)
    about.writeUInt32LE(bytes.length, 18)
    about.writeUInt16LE(path.length, 22)
    parts.push(Buffer.from("PK\x03\x04"), about, path, packed)
    const more = Buffer.alloc(14)
    more.writeUInt32LE(at, 10)
    list.push(Buffer.from("PK\x01\x02"), Buffer.from([20, 0]), about, more, path)
    at += 30 + path.length + packed.length
  }
  const index = Buffer.concat(list), end = Buffer.alloc(22)
  end.write("PK\x05\x06", "latin1")
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(index.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, index, end])
}
