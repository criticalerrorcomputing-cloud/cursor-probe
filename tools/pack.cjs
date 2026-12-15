// Rebuild the compact ship from a full-resolution CEC hull and its own paint.
// node tools/pack.cjs <source-directory> <ship-id> [triangle-budget]
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const T = require("three");
const { MeshBVH } = require("three-mesh-bvh");
const { MeshoptSimplifier: opt } = require("meshoptimizer");

const [, , dir, id, budget = id === "dreadnaught" ? 3200 : 2400] = process.argv;
const source = id === "red-leader" ? "fighter" : id;
const size = 896;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const out = path.resolve(__dirname, "../extension/models");
const V = T.Vector3;
const point = (array, i) => new V().fromArray(array, i*3);

async function loadHull() {
  const file = fs.readdirSync(dir).find(f => source === "titan" ? f === "titan-rigged.glb" :
    f.toLowerCase().startsWith(source) && /clean.*\.glb$/i.test(f));
  assert(file && source !== "probe", "Use an original clean hull or Titan's full model");
  const glb = fs.readFileSync(path.join(dir, file));
  const end = 20 + glb.readUInt32LE(12);
  const g = JSON.parse(glb.toString("utf8", 20, end));
  const view = i => {
    const v = g.bufferViews[i];
    assert(!v.byteStride);
    const start = end + 8 + (v.byteOffset || 0);
    return glb.subarray(start, start + v.byteLength);
  };
  function read(i, width) {
    const a = g.accessors[i], b = view(a.bufferView);
    const Type = {5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array}[a.componentType];
    return new Type(b.buffer, b.byteOffset + (a.byteOffset || 0), width*a.count);
  }
  // All parts of the original exterior use the same image. Leave out the
  // separately instanced interior and fittings on the full Titan.
  const parts = g.meshes[0].primitives;
  const imageIndex = p => g.textures[g.materials[p.material].pbrMetallicRoughness.baseColorTexture.index].source;
  assert(parts.every(p => imageIndex(p) === imageIndex(parts[0])));
  const color = view(g.images[imageIndex(parts[0])].bufferView);
  const image = await sharp(color).removeAlpha().resize(2048,2048).raw().toBuffer();
  const count = key => parts.reduce((n,p) => n + g.accessors[key(p)].count, 0);
  const vertices = count(p => p.attributes.POSITION);
  const pos = new Float32Array(vertices*3), uv = new Float32Array(vertices*2);
  const indices = new Uint32Array(count(p => p.indices));
  let vertex = 0, index = 0;
  for (const p of parts) {
    const xyz = read(p.attributes.POSITION,3);
    pos.set(xyz,vertex*3);
    uv.set(read(p.attributes.TEXCOORD_0,2),vertex*2);
    for (const i of read(p.indices,1)) indices[index++] = i+vertex;
    vertex += xyz.length/3;
  }
  // The extension's local +X is the nose, +Y the top. Source translations
  // cancel when the hull is centered. Keep the GLB texture coordinates intact.
  const axes = new T.Matrix4();
  if (["battleship","titan"].includes(source)) axes.makeRotationY(-Math.PI/2);
  else if (source !== "destroyer") axes.set(0,1,0,0, 1,0,0,0, 0,0,-1,0, 0,0,0,1);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.BufferAttribute(pos,3));
  geometry.setIndex(new T.BufferAttribute(indices,1));
  geometry.applyMatrix4(axes);
  geometry.center();
  geometry.scale(...Array(3).fill(1/geometry.boundingBox.getSize(new V()).x));
  return { geometry, pos, uv, indices, image };
}

function simplify({pos, indices}) {
  // Weld duplicate positions only on the reduction copy. Never weld the UV
  // seams of the source mesh that supplies the surface samples below.
  const map = opt.generatePositionRemap(pos.map(x => Math.round(x*20000)/20000), 3);
  const welded = new Uint32Array(indices.length);
  let n = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = map[indices[i]], b = map[indices[i+1]], c = map[indices[i+2]];
    if (a === b || b === c || a === c) continue;
    welded[n++] = a;
    welded[n++] = b;
    welded[n++] = c;
  }
  const [low, error] = opt.simplify(welded.subarray(0,n), pos, 3, budget*3, .05, ["Permissive","Prune"]);
  assert(low.length > 0 && low.length <= 65535, "Reduction failed");
  console.log(id, indices.length/3, "to", low.length/3, "triangles, error", error.toFixed(5));
  const faces = [], adjacent = new Map();
  for (let i = 0; i < low.length; i += 3) {
    let ids = Array.from(low.subarray(i,i+3));
    let corners = ids.map(j => point(pos,j));
    const lengths = corners.map((p,k) => p.distanceTo(corners[(k+1)%3]));
    const w = Math.max(...lengths), first = lengths.indexOf(w);
    const order = list => list.slice(first).concat(list.slice(0,first));
    ids = order(ids);
    corners = order(corners);
    const [a,b,c] = corners;
    const normal = T.Triangle.getNormal(a,b,c,new V());
    const edge = b.clone().sub(a).normalize();
    const tip = c.clone().sub(a).dot(edge);
    const h = c.distanceTo(a.clone().addScaledVector(edge,tip));
    if (h < 1e-8) continue;
    for (const j of ids) {
      if (!adjacent.has(j)) adjacent.set(j,[]);
      adjacent.get(j).push(normal);
    }
    faces.push({ids, corners, normal, w, h, tip});
  }
  // Average adjacent normals on smooth surfaces only. Keep hard panel edges.
  for (const f of faces) f.normals = f.ids.map(i => {
    const sum = new V();
    for (const n of adjacent.get(i)) if (n.dot(f.normal) > .68) sum.add(n);
    return sum.normalize();
  });
  return faces;
}

// Pack one independent UV island per simplified triangle. The longest edge
// is horizontal. Two pixels of edge padding keep filtering inside the island.
function place(faces) {
  faces.sort((a,b) => b.h-a.h);
  function fit(density) {
    let left = 0, top = 0, row = 0;
    for (const f of faces) {
      const width = Math.ceil(f.w*density)+5, height = Math.ceil(f.h*density)+5;
      if (left+width > size) { left = 0; top += row; row = 0; }
      if (width > size || top+height > size) return false;
      Object.assign(f,{left,top,width,height});
      left += width;
      row = Math.max(row, height);
    }
    return true;
  }
  let lo = 1, hi = size*2;
  while (hi-lo > 1) {
    const mid = Math.floor((lo+hi)/2);
    if (fit(mid)) lo = mid;
    else hi = mid;
  }
  assert(fit(lo));
}

function bake(hull, faces) {
  const {geometry, pos, indices, uv, image} = hull;
  // MeshBVH reorders the original index buffer in place. Use that same
  // buffer for barycentric interpolation of its untouched source texcoords.
  const tree = new MeshBVH(geometry);
  const hit = {}, tri = new T.Triangle(), weights = new V(), sample = new V();
  const rgb = Buffer.alloc(size*size*3);
  for (const f of faces) {
    const [a,b,c] = f.corners;
    const dx = f.width-5, dy = f.height-5, tip = dx*f.tip/f.w;
    const u = f.left+2.5, v = f.top+2.5;
    f.uv = [[u,v],[u+dx,v],[u+tip,v+dy]];
    for (let j=0; j<f.height; j++) {
      const z = clamp((j-2)/dy, 0, 1);
      const l = tip*z, r = l+(1-z)*dx;
      const first = Math.floor(l)+2, last = Math.ceil(r)+2;
      const row = ((f.top+j)*size+f.left)*3;
      for (let k=first; k<=last; k++) {
        const y = clamp((k-2-l)/dx, 0, 1-z);
        sample.copy(a).multiplyScalar(1-y-z).addScaledVector(b,y).addScaledVector(c,z);
        tree.closestPointToPoint(sample,hit);
        const m = hit.faceIndex*3, ia = indices[m], ib = indices[m+1], ic = indices[m+2];
        tri.a.fromArray(pos,ia*3);
        tri.b.fromArray(pos,ib*3);
        tri.c.fromArray(pos,ic*3);
        if (!tri.getBarycoord(hit.point,weights)) weights.set(1,0,0);
        const texel = axis => clamp(Math.floor(2048*(uv[ia*2+axis]*weights.x +
          uv[ib*2+axis]*weights.y + uv[ic*2+axis]*weights.z)),0,2047);
        const s = (texel(1)*2048+texel(0))*3;
        const dst = row+3*k;
        rgb[dst] = image[s];
        rgb[dst+1] = image[s+1];
        rgb[dst+2] = image[s+2];
      }
      for (let k=0; k<first; k++) rgb.copy(rgb,row+3*k,row+3*first,row+3*first+3);
      for (let k=last+1; k<f.width; k++) rgb.copy(rgb,row+3*k,row+3*last,row+3*last+3);
    }
  }
  return rgb;
}

async function pack() {
  await opt.ready;
  const hull = await loadHull();
  const faces = simplify(hull);
  place(faces);
  const rgb = bake(hull,faces);
  const mesh = Buffer.alloc(faces.length*3*15);
  let i = 0;
  for (const f of faces) for (let k=0; k<3; k++, i++) {
    mesh.writeUInt16LE(i,2*i);
    const start = faces.length*6 + i*13;
    for (let j=0; j<3; j++) {
      mesh.writeInt16LE(Math.round(f.corners[k].getComponent(j)*30000),start+2*j);
      mesh.writeInt8(Math.round(f.normals[k].getComponent(j)*127),start+6+j);
    }
    for (let j=0; j<2; j++) mesh.writeUInt16LE(Math.round(f.uv[k][j]/size*65535),start+9+j*2);
  }
  if (id === "red-leader") {
    // Tint Fighter's painted panels, preserving the metallic gray and glass.
    for (let p=0; p<rgb.length; p+=3) {
      const r = rgb[p], g = rgb[p+1], b = rgb[p+2];
      const paint = clamp((b-g-5)/18,0,1) * clamp((b-r+5)/14,0,1);
      const value = (r+g+b)/3;
      rgb[p]   = clamp(r + (1.35*value + 18 - r)*paint,0,255);
      rgb[p+1] = g + (.18*value - g)*paint;
      rgb[p+2] = b + (.22*value - b)*paint;
    }
  }
  const texture = sharp(rgb,{raw:{width:size,height:size,channels:3}});
  const base = await texture.webp({quality:91,smartSubsample:true}).toBuffer();
  const asset = {id, triangles: faces.length, centerY:0, size, mesh:mesh.toString("base64"),
    base:base.toString("base64"), glow:null};
  const js = "globalThis.cursorProbeAsset = "+JSON.stringify(asset)+";\n";
  fs.writeFileSync(path.join(out,id+".js"),js);
  console.log(id,js.length,"bytes");
}
pack().catch(e => { console.error(e); process.exitCode = 1; });
