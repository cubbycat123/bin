// Writes 3MF, which is STL's colour-carrying replacement.
//
// An STL is nothing but loose triangles: no colour, no materials, no idea
// which triangle belongs to which part. 3MF is a zip holding an XML model, so
// it can say "this object is the lid, and it is this green". Bambu Studio,
// PrusaSlicer, Cura, Orca and Windows 3D Viewer all read it; a multi-material
// printer can map one colour to one filament.
//
// No dependencies: the zip container is written by hand, deflated with
// node:zlib. Vertices are shared between triangles, which also makes the file
// a good deal smaller than the equivalent STL.

import { deflateRawSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'

const CRC = (() => {
  const table = new Int32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c
  }
  return table
})()

function crc32(buf) {
  let c = -1
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

/** A zip of stored-then-deflated entries, enough for the 3MF container. */
function zip(entries) {
  const locals = []
  const central = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const body = deflateRawSync(data)
    const sum = crc32(data)

    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed
    local.writeUInt16LE(0, 6) // flags
    local.writeUInt16LE(8, 8) // deflate
    local.writeUInt16LE(0, 10) // time
    local.writeUInt16LE(0x21, 12) // date: 1 Jan 1980, so the file is reproducible
    local.writeUInt32LE(sum, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    nameBuf.copy(local, 30)
    locals.push(local, body)

    const dir = Buffer.alloc(46 + nameBuf.length)
    dir.writeUInt32LE(0x02014b50, 0)
    dir.writeUInt16LE(20, 4)
    dir.writeUInt16LE(20, 6)
    dir.writeUInt16LE(0, 8)
    dir.writeUInt16LE(8, 10)
    dir.writeUInt16LE(0, 12)
    dir.writeUInt16LE(0x21, 14)
    dir.writeUInt32LE(sum, 16)
    dir.writeUInt32LE(body.length, 20)
    dir.writeUInt32LE(data.length, 24)
    dir.writeUInt16LE(nameBuf.length, 28)
    // extra length, comment length, disk number and attributes are all zero,
    // which Buffer.alloc has already taken care of
    dir.writeUInt32LE(offset, 42)
    nameBuf.copy(dir, 46)
    central.push(dir)

    offset += local.length + body.length
  }

  const dirBuf = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(dirBuf.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, dirBuf, end])
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

/** Triangles sharing vertices, the way 3MF wants them. */
function indexed(triangles) {
  const seen = new Map()
  const vertices = []
  const faces = []
  for (const t of triangles) {
    const face = t.v.map((p) => {
      const key = p.map((n) => n.toFixed(4)).join()
      let at = seen.get(key)
      if (at === undefined) {
        at = vertices.length
        vertices.push(p)
        seen.set(key, at)
      }
      return at
    })
    if (face[0] !== face[1] && face[1] !== face[2] && face[0] !== face[2]) faces.push(face)
  }
  return { vertices, faces }
}

/**
 * Write a 3MF.
 *
 * parts: [{ name, colour: '#RRGGBB', triangles }] — one object each, so a
 * slicer lists them separately and can give each its own filament.
 */
export function writeThreeMF(file, title, parts) {
  const colours = parts
    .map((p) => `   <m:color color="${esc(p.colour)}FF" />`)
    .join('\n')

  const objects = parts
    .map(({ name, triangles }, i) => {
      const { vertices, faces } = indexed(triangles)
      const v = vertices
        .map(([x, y, z]) => `     <vertex x="${+x.toFixed(4)}" y="${+y.toFixed(4)}" z="${+z.toFixed(4)}" />`)
        .join('\n')
      const f = faces.map(([a, b, c]) => `     <triangle v1="${a}" v2="${b}" v3="${c}" />`).join('\n')
      return `  <object id="${i + 2}" name="${esc(name)}" type="model" pid="1" pindex="${i}">
   <mesh>
    <vertices>
${v}
    </vertices>
    <triangles>
${f}
    </triangles>
   </mesh>
  </object>`
    })
    .join('\n')

  const items = parts.map((_, i) => `  <item objectid="${i + 2}" />`).join('\n')

  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US"
 xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
 xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">
 <metadata name="Title">${esc(title)}</metadata>
 <metadata name="Application">Binlet drawings/make-case.mjs</metadata>
 <resources>
  <m:colorgroup id="1">
${colours}
  </m:colorgroup>
${objects}
 </resources>
 <build>
${items}
 </build>
</model>
`

  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml" />
</Types>
`
  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" />
</Relationships>
`

  const buf = zip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rels, 'utf8') },
    { name: '3D/3dmodel.model', data: Buffer.from(model, 'utf8') },
  ])
  writeFileSync(file, buf)
  return { bytes: buf.length, objects: parts.length }
}
