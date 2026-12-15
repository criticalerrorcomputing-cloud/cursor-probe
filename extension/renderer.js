// Small software rasterizer based on CEC's storefront Probe. No page WebGL
// context, external modules, network requests or ongoing idle render loop.
globalThis.createShip = async function createShip(canvas, asset, ports = []) {
  const bytes = encoded => Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  let raw = bytes(asset.mesh);
  if (asset.skin === "christmas") {
    // Keep the paid pack's fabric and fleece. Its low-detail body folds UV
    // seams across panels, so draw the common Probe hull under that paint.
    const hull = globalThis.cursorProbeAsset;
    const body = bytes(hull.mesh), n = hull.triangles*3;
    const [trim,,end] = asset.ends;
    const hat = new Uint16Array(raw.buffer,trim*2,end-trim);
    const vertexCount = (body.length-2*n)/13;
    const combined = new Uint8Array(body.length+raw.length-2*trim);
    combined.set(body.subarray(0,2*n));
    combined.set(new Uint8Array(hat.map(i => i+vertexCount).buffer),2*n);
    combined.set(body.subarray(2*n),2*(n+hat.length));
    combined.set(raw.subarray(2*end),body.length+2*hat.length);
    raw = combined;
    asset = { ...asset, triangles:(n+hat.length)/3, ends:asset.ends.map(i => i-trim+n) };
  }
  const idx = new Uint16Array(raw.buffer, 0, asset.triangles * 3);
  const data = new DataView(raw.buffer, idx.byteLength);
  const count = data.byteLength / 13;
  // Project engine centers as extra unindexed vertices. This gives the
  // wake exactly the same rotation and scale as the last rasterized hull.
  const vertices = count + ports.length;
  const points = new Float32Array(vertices * 3);
  ports.forEach(({point}, i) => points.set(point, (count+i)*3));
  const normals = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < 3; j++) {
      points[i*3+j] = data.getInt16(i*13+j*2, true) / 30000;
      normals[i*3+j] = data.getInt8(i*13+6+j) / 127;
    }
    points[i*3+1] -= asset.centerY;
    for (let j = 0; j < 2; j++) {
      uv[i*2+j] = data.getUint16(i*13+9+j*2, true) / 65535 * asset.size;
    }
  }

  async function texture(source) {
    const image = await createImageBitmap(new Blob([bytes(source)], { type: "image/webp" }));
    const surface = new OffscreenCanvas(asset.size, asset.size);
    const context = surface.getContext("2d");
    context.drawImage(image, 0, 0, asset.size, asset.size);
    image.close();
    return context.getImageData(0, 0, asset.size, asset.size).data;
  }
  const [base, glow] = await Promise.all([texture(asset.base), asset.glow && texture(asset.glow)]);
  const n = canvas.width;
  const context = canvas.getContext("2d");
  const frame = context.createImageData(n, n);
  const pixels = frame.data;
  const depth = new Float32Array(n*n);
  const [X, Y, Z, light, rim] = Array.from({ length: 5 }, () => new Float32Array(vertices));
  const body = asset.id === "probe" ? n*216/280 : n;
  const scale = body * .91;
  const stride = asset.size*4;

  function filtered(s, fx, fy) {
    const top = base[s] + fx*(base[s+4]-base[s]);
    const bottom = base[s+stride] + fx*(base[s+stride+4]-base[s+stride]);
    return top + fy*(bottom-top);
  }

  return function draw(yaw, tilt, bank = 0) {
    const cr = Math.cos(bank), sr = Math.sin(bank);
    const a = Math.cos(yaw), b = Math.sin(yaw), c = Math.cos(tilt), d = Math.sin(tilt);
    pixels.fill(0);
    depth.fill(-2);
    for (let i = 0, j = 0; i < vertices; i++, j += 3) {
      const x = points[j], u = points[j+1], v = points[j+2];
      const y = u*cr-v*sr, z = v*cr+u*sr, p = x*a+z*b;
      X[i] = n/2 + scale*(x*b-z*a);
      Y[i] = n/2 - scale*(y*c-p*d);
      Z[i] = p*c+y*d;
      if (i >= count) {
        const port = ports[i-count];
        port.x = (X[i]-n/2)/scale;
        port.y = (Y[i]-n/2)/scale;
        continue;
      }
      const up = normals[j+1]*cr-normals[j+2]*sr;
      const side = normals[j+2]*cr+normals[j+1]*sr;
      const nx = normals[j]*b-side*a, t = normals[j]*a+side*b;
      const ny = up*c-t*d, nz = t*c+up*d;
      light[i] = .74 + .68*Math.max(0, ny*.63-nx*.55+nz*.52) + .28*Math.max(0, nz);
      const edge = 1-Math.abs(nz);
      rim[i] = edge*edge*edge*.69;
    }

    for (let k = 0; k < idx.length; k += 3) {
      const i = idx[k], j = idx[k+1], m = idx[k+2];
      const x = X[i], y = Y[i], dx = X[j]-x, dy = Y[j]-y, ex = X[m]-x, ey = Y[m]-y;
      const det = dx*ey-dy*ex;
      if (Math.abs(det) < .01) continue;
      const x0 = Math.max(0, Math.floor(Math.min(x, X[j], X[m])));
      const x1 = Math.min(n-1, Math.ceil(Math.max(x, X[j], X[m])));
      const y0 = Math.max(0, Math.floor(Math.min(y, Y[j], Y[m])));
      const y1 = Math.min(n-1, Math.ceil(Math.max(y, Y[j], Y[m])));
      for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
        const r = px+.5-x, t = py+.5-y;
        const u = (r*ey-t*ex)/det, v = (t*dx-r*dy)/det, w = 1-u-v;
        if (u < 0 || v < 0 || w < 0) continue;
        const z = w*Z[i]+u*Z[j]+v*Z[m], pos = py*n+px;
        if (z < depth[pos]) continue;
        depth[pos] = z;
        const tx = w*uv[i*2]+u*uv[j*2]+v*uv[m*2];
        const ty = w*uv[i*2+1]+u*uv[j*2+1]+v*uv[m*2+1];
        const o = pos*4;
        const l = w*light[i]+u*light[j]+v*light[m], edge = w*rim[i]+u*rim[j]+v*rim[m];
        if (asset.ends && k >= asset.ends[0]) {
          const wool = k >= asset.ends[1];
          pixels[o] = (wool ? 219 : 151)*l + edge*35;
          pixels[o+1] = (wool ? 211 : 8)*l + edge*23;
          pixels[o+2] = (wool ? 204 : 25)*l + edge*37;
        } else if (glow) {
          // Storefront Probe retains its original color and emissive maps.
          const s = (Math.min(asset.size-1,ty|0)*asset.size+Math.min(asset.size-1,tx|0))*4;
          pixels[o] = base[s]*l + glow[s]*1.8 + edge*50;
          pixels[o+1] = base[s+1]*l + glow[s+1]*1.5 + edge*118;
          pixels[o+2] = base[s+2]*l + glow[s+2] + edge*180;
        } else {
          // The baked islands have gutters around every face. Sample across
          // adjacent texel centers to avoid sparkling details during a turn.
          const x0 = (tx-.5)|0, y0 = (ty-.5)|0, s = y0*stride+x0*4;
          const fx = tx-.5-x0, fy = ty-.5-y0;
          pixels[o] = filtered(s,fx,fy)*l + edge*50;
          pixels[o+1] = filtered(s+1,fx,fy)*l + edge*118;
          pixels[o+2] = filtered(s+2,fx,fy)*l + edge*180;
        }
        pixels[o+3] = 255;
      }
    }
    context.putImageData(frame, 0, 0);
    if (asset.id === "probe" && a*c > .22) {
      const x = n/2+scale*.323*b, y = n/2+scale*(.002*c+.323*a*d);
      const radius = body/12;
      const eye = context.createRadialGradient(x, y, 0, x, y, radius);
      eye.addColorStop(0, "#fff7cd");
      eye.addColorStop(.23, "#ffb63c");
      eye.addColorStop(.48, "#ff7419bb");
      eye.addColorStop(1, "#ff620000");
      context.fillStyle = eye;
      context.fillRect(x-radius, y-radius, radius*2, radius*2);
    }
  };
};
