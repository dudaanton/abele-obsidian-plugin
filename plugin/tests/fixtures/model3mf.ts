import { zipSync, strToU8 } from 'fflate'

/** Two differently coloured build items, with one translated across the plate. */
export function twoObject3mf(): ArrayBuffer {
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>
    <basematerials id="1"><base name="Red" displaycolor="#FF0000"/><base name="Green" displaycolor="#00FF00"/></basematerials>
    <object id="2" type="model" pid="1" pindex="0"><mesh>
      <vertices><vertex x="0" y="0" z="0"/><vertex x="8" y="0" z="0"/><vertex x="0" y="8" z="0"/><vertex x="0" y="0" z="8"/></vertices>
      <triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="0" v2="3" v3="2"/><triangle v1="1" v2="2" v3="3"/></triangles>
    </mesh></object>
    <object id="3" type="model" pid="1" pindex="1"><mesh>
      <vertices><vertex x="0" y="0" z="0"/><vertex x="8" y="0" z="0"/><vertex x="0" y="8" z="0"/><vertex x="0" y="0" z="8"/></vertices>
      <triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="0" v2="3" v3="2"/><triangle v1="1" v2="2" v3="3"/></triangles>
    </mesh></object>
  </resources>
  <build><item objectid="2"/><item objectid="3" transform="1 0 0 0 1 0 0 0 1 10 0 0"/></build>
</model>`
  const relationships = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="r0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`
  const archive = zipSync({
    '_rels/.rels': strToU8(relationships),
    '3D/3dmodel.model': strToU8(model),
  })
  return archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength)
}
