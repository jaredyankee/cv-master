/**
 * A minimal ZIP writer: stored (uncompressed) entries, UTF-8 names.
 *
 * Written here rather than pulled in as a dependency because exporting a
 * few dozen text files needs none of what a ZIP library carries. Stored
 * entries skip compression entirely; job descriptions and resumes are small
 * enough that it doesn't matter, and every unzip tool reads them.
 *
 * Limits: no ZIP64, so under 65,535 entries and 4 GB — far past any export.
 */

const encoder = new TextEncoder()

let crcTable = null
function crc32(bytes) {
    if (!crcTable) {
        crcTable = new Uint32Array(256)
        for (let n = 0; n < 256; n++) {
            let c = n
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
            crcTable[n] = c >>> 0
        }
    }
    let crc = 0xffffffff
    for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
    return (crc ^ 0xffffffff) >>> 0
}

/** MS-DOS time and date fields, which is what ZIP stores. */
function dosDateTime(d) {
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)
    const date = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
    return { time, date }
}

/**
 * @param {{ path: string, content: string | Uint8Array }[]} files
 * @param {Date} [when]  timestamp stamped on every entry
 * @returns {Uint8Array} the whole archive
 */
export function zipFiles(files, when = new Date()) {
    const { time, date } = dosDateTime(when)
    const locals = []
    const centrals = []
    let offset = 0

    for (const file of files) {
        const name = encoder.encode(file.path)
        const data = typeof file.content === 'string' ? encoder.encode(file.content) : file.content
        const crc = crc32(data)

        const local = new DataView(new ArrayBuffer(30))
        local.setUint32(0, 0x04034b50, true)   // local file header signature
        local.setUint16(4, 20, true)           // version needed
        local.setUint16(6, 0x0800, true)       // flags: names are UTF-8
        local.setUint16(8, 0, true)            // method: stored
        local.setUint16(10, time, true)
        local.setUint16(12, date, true)
        local.setUint32(14, crc, true)
        local.setUint32(18, data.length, true) // compressed size
        local.setUint32(22, data.length, true) // uncompressed size
        local.setUint16(26, name.length, true)
        local.setUint16(28, 0, true)           // extra field length
        locals.push(new Uint8Array(local.buffer), name, data)

        const central = new DataView(new ArrayBuffer(46))
        central.setUint32(0, 0x02014b50, true) // central directory signature
        central.setUint16(4, 20, true)         // version made by
        central.setUint16(6, 20, true)         // version needed
        central.setUint16(8, 0x0800, true)
        central.setUint16(10, 0, true)
        central.setUint16(12, time, true)
        central.setUint16(14, date, true)
        central.setUint32(16, crc, true)
        central.setUint32(20, data.length, true)
        central.setUint32(24, data.length, true)
        central.setUint16(28, name.length, true)
        // extra, comment, disk start, internal attrs, external attrs: all 0
        central.setUint32(42, offset, true)    // where the local header starts
        centrals.push(new Uint8Array(central.buffer), name)

        offset += 30 + name.length + data.length
    }

    const centralSize = centrals.reduce((n, part) => n + part.length, 0)
    const end = new DataView(new ArrayBuffer(22))
    end.setUint32(0, 0x06054b50, true)         // end of central directory
    end.setUint16(8, files.length, true)       // entries on this disk
    end.setUint16(10, files.length, true)      // entries total
    end.setUint32(12, centralSize, true)
    end.setUint32(16, offset, true)            // central directory offset

    const parts = [...locals, ...centrals, new Uint8Array(end.buffer)]
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of parts) { out.set(p, at); at += p.length }
    return out
}
