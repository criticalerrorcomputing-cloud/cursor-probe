// Offline packer for CEC's prepared, indexed space-*-{far,medium}.glb files.
// Usage: node tools/pack.cjs <models-directory> <ship-id> [triangle-budget]
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const T = require("three");
const { MeshoptSimplifier } = require("meshoptimizer");

const [, , dir, id, budget = 1650] = process.argv;
const source = id === "red-leader" ? "fighter" : id;
const large = ["dreadnaught", "battlecruiser"].includes(source);
const lod = large ? "medium" : "far";
const file = fs.readFileSync(path.join(dir, "space-" + source + "-" + lod + ".glb"));
const end = 20 + file.readUInt32LE(12);
const gltf = JSON.parse(file.toString("utf8", 20, end));
const binary = file.subarray(end + 8);
const positions = [], normals = [], texcoords = [], indices = [], materials = [];
const slots = new Map();

function read(index, width) {
  const a = gltf.accessors[index], v = gltf.bufferViews[a.bufferView];
  assert(!v.byteStride && a.componentType === (width === 1 ? 5125 : 5126));
  const array = width === 1 ? Uint32Array : Float32Array;
  return new array(binary.buffer, binary.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0), a.count * width);
}

function visit(index, parent) {
  const node = gltf.nodes[index];
  const transform = node.matrix ? new T.Matrix4().fromArray(node.matrix) : new T.Matrix4().compose(
    new T.Vector3(...(node.translation || [0,0,0])),
    new T.Quaternion(...(node.rotation || [0,0,0,1])),
    new T.Vector3(...(node.scale || [1,1,1])));
  transform.premultiply(parent);
  const normal = new T.Matrix3().getNormalMatrix(transform);
  for (const p of gltf.meshes[node.mesh]?.primitives || []) {
    const mat = gltf.materials[p.material], pbr = mat.pbrMetallicRoughness;
    // Spend these hulls' budget on their silhouette instead of hangar interiors.
    if (large && !/Original_Armor|Flush_Bay_Armor|Nose_Painted_Metal/.test(mat.name)) continue;
    const xyz = read(p.attributes.POSITION, 3), norm = read(p.attributes.NORMAL, 3);
    const uv = p.attributes.TEXCOORD_0 == null ? new Float32Array(xyz.length/3*2) : read(p.attributes.TEXCOORD_0, 2);
    const faces = read(p.indices, 1);
    const base = pbr?.baseColorTexture?.index, glow = mat.emissiveTexture?.index;
    const key = base == null ? "solid" : base + "/" + glow;
    if (!slots.has(key)) slots.set(key, { base, glow, faces: 0 });
    const slot = slots.get(key);
    slot.faces += faces.length;
    const offset = positions.length/3;
    const v = new T.Vector3();
    for (let i = 0; i < xyz.length/3; i++) {
      positions.push(...v.fromArray(xyz, i*3).applyMatrix4(transform).toArray());
      normals.push(...v.fromArray(norm, i*3).applyNormalMatrix(normal).toArray());
      texcoords.push(uv[i*2], uv[i*2+1]);
      materials.push(slot);
    }
    for (const n of faces) indices.push(offset+n);
  }
  for (const child of node.children || []) visit(child, transform);
}

// The renderer looks down +X with Y up. Normalize each ship's original axes.
const axes = new T.Matrix4();
if (source === "cruiser") axes.set(0,1,0,0, 1,0,0,0, 0,0,-1,0, 0,0,0,1);
else if (source !== "destroyer") axes.makeRotationY(-Math.PI/2);
for (const index of gltf.scenes[gltf.scene || 0].nodes) visit(index, axes);

async function atlas(key, size) {
  const layers = [];
  for (const slot of slots.values()) {
    const i = slot[key];
    const { left, top, width } = slot;
    if (i == null) continue;
    const uri = gltf.images[gltf.textures[i].source].uri;
    let image = sharp(path.join(dir, "space-textures", path.basename(uri))).resize(width, width, { fit: "fill" });
    // Prefilter the texture for the 80px overlay. The long UV seams of the
    // low-detail ships otherwise sparkle when a turn moves by one pixel.
    image = image.blur(Math.max(.6, width/190));
    if (key === "base") {
      if (id === "red-leader") image = image.linear([1.35,.50,.55],[16,2,4]);
      else if (["battlecruiser","dreadnaught"].includes(id)) image = image.linear([1.6,1.7,1.8],[28,34,45]);
      else image = image.linear([.95,.95,.97],[5,6,10]);
    }
    const input = await image.png().toBuffer();
    layers.push({ input, left, top });
  }
  if (!layers.length) return null;
  const background = key === "base" ? "#637187" : "#000000";
  return (await sharp({ create: { width: size, height: size, channels: 3, background } })
    .composite(layers).webp({ quality: 82 }).toBuffer()).toString("base64");
}

async function pack() {
  await MeshoptSimplifier.ready;
  const pos = Float32Array.from(positions);
  const bounds = new T.Box3().setFromArray(pos);
  const center = bounds.getCenter(new T.Vector3());
  const scale = bounds.getSize(new T.Vector3()).x;
  const faces = Uint32Array.from(indices);
  const [simple] = faces.length <= budget*3 ? [faces] :
    MeshoptSimplifier.simplify(faces, pos, 3, budget*3, .15,
      source === "battlecruiser" ? ["Permissive"] : ["Permissive", "Prune"]);
  const [map, count] = MeshoptSimplifier.compactMesh(simple);
  assert(count < 65536 && simple.length > 0);

  // Keep the main hull texture large, then pack trim and accent materials around it.
  const size = slots.size === 1 ? 512 : 768;
  const sorted = [...slots.values()].sort((a,b) => b.faces-a.faces);
  assert(sorted.length <= 9);
  for (const [i, slot] of sorted.entries()) {
    slot.width = i === 0 ? 512 : 256;
    slot.left = i === 0 ? 0 : i < 4 ? 512 : (i-4)*256;
    slot.top = i === 0 ? 0 : Math.min(i-1, 2)*256;
    if (i >= 5) {
      slot.width = 128;
      slot.left = 256 + ((i-5)%2)*128;
      slot.top = 512 + Math.floor((i-5)/2)*128;
    }
  }
  const mesh = Buffer.alloc(simple.byteLength/2 + count*13);
  simple.forEach((n,i) => mesh.writeUInt16LE(n, 2*i));
  const pivot = center.toArray();
  map.forEach((n,i) => {
    if (n === 0xffffffff) return;
    const start = simple.length*2 + n*13;
    for (let j = 0; j < 3; j++) {
      mesh.writeInt16LE(Math.round(30000*(pos[i*3+j]-pivot[j])/scale), start+j*2);
      mesh.writeInt8(Math.round(normals[i*3+j]*127), start+6+j);
    }
    const slot = materials[i];
    for (let j = 0; j < 2; j++) {
      const uv = Math.min(1, Math.max(0, texcoords[i*2+j]));
      const coord = (j ? slot.top : slot.left) + 1 + uv*(slot.width-2);
      mesh.writeUInt16LE(Math.round(coord/size*65535), start+9+j*2);
    }
  });
  const asset = { id, triangles: simple.length/3, centerY: 0, size, mesh: mesh.toString("base64"),
    base: await atlas("base", size), glow: await atlas("glow", size) };
  const output = "globalThis.cursorProbeAsset = " + JSON.stringify(asset) + ";\n";
  fs.writeFileSync(path.join(__dirname, "../extension/models", id + ".js"), output);
  console.log(id, faces.length/3, "->", asset.triangles, "triangles,", output.length, "bytes");
}
pack().catch(e => { console.error(e); process.exitCode = 1; });
