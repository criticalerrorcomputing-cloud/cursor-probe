// Pack the original Probe without collapsing across UV seams. Both paint
// schemes use this hull. The Christmas pack supplies its own hat and maps.
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const assert = require("node:assert/strict");
const glb = fs.readFileSync(process.argv[2]);
const end = 20 + glb.readUInt32LE(12);
const g = JSON.parse(glb.toString("utf8",20,end));
function view(index) {
  const v = g.bufferViews[index];
  assert(!v.byteStride);
  const offset = end + 8 + (v.byteOffset || 0);
  return glb.subarray(offset, offset+v.byteLength);
}
function read(index, width) {
  const a = g.accessors[index], b = view(a.bufferView);
  const Type = {5123:Uint16Array,5125:Uint32Array,5126:Float32Array}[a.componentType];
  return new Type(b.buffer, b.byteOffset+(a.byteOffset || 0), width*a.count);
}
const p = g.meshes[0].primitives[0];
const pos = read(p.attributes.POSITION,3);
const normals = read(p.attributes.NORMAL,3);
const uv = read(p.attributes.TEXCOORD_0,2);
const indices = read(p.indices,1);
const centerY = .43661, size = 768;
const mesh = Buffer.alloc(indices.length*2+pos.length/3*13);
for (const [i,index] of indices.entries()) mesh.writeUInt16LE(index,2*i);
for (let i=0; i<pos.length/3; i++) {
  const start = indices.length*2+i*13;
  for (let axis=0; axis<3; axis++) {
    // GLB nose is -Z. The renderer looks down +X at rest.
    const j = i*3+2-axis, sign = axis === 0 ? -1 : 1;
    const x = pos[j]*sign/9 + (axis === 1 ? centerY : 0);
    mesh.writeInt16LE(Math.round(x*30000),start+2*axis);
    mesh.writeInt8(Math.round(normals[j]*sign*127),start+6+axis);
  }
  for (let axis=0; axis<2; axis++) mesh.writeUInt16LE(Math.round(uv[i*2+axis]*65535),start+9+axis*2);
}
async function map(name) {
  const image = g.images.find(im => im.name === name);
  const bytes = await sharp(view(image.bufferView)).resize(size,size).webp({quality:92,smartSubsample:true}).toBuffer();
  return bytes.toString("base64");
}
async function pack() {
  const asset = {id:"probe",triangles:indices.length/3,centerY,size,mesh:mesh.toString("base64"),
    base:await map("probe-color"),glow:await map("probe-emissive")};
  const js = "globalThis.cursorProbeAsset = "+JSON.stringify(asset)+";\n";
  fs.writeFileSync(path.join(__dirname,"../extension/models/probe.js"),js);
  console.log(asset.triangles,"triangles",js.length,"bytes");
}
pack().catch(err => { console.error(err); process.exitCode = 1; });
