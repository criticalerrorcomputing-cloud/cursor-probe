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
  const wet = asset.skin === "alien";
  const dragon = asset.skin === "dragon";
  const normalZ = (wet || dragon) && new Float32Array(vertices);
  const sat = x => Math.max(0, Math.min(x,1));
  function scales(o,x,y,z,r,g,b,fore,up,side) {
    // Narrow reflections break across individual armor plates. The
    // original texture masks the gold scales, ruby wings and blue steel.
    const inv=1/Math.sqrt(x*x+y*y+z*z+.00001);
    x*=inv; y*=inv; z*=inv;
    const gold=sat((g-b+7)/24)*sat((r-b+5)/22);
    const wing=sat((side-.206)*95);
    const ruby=wing*sat((r-g-6)/35)*sat((.60*r-g+19)/23);
    const steel=1-Math.max(gold,ruby);
    const key=sat(.72*y-.45*x+.53*z);
    const fresnel=(1-Math.abs(z))**3;
    const panel=sat(1-11*(y-.53+.18*x)**2-1.25*(x+.16)**2);
    const slash=sat(1-26*(x-.61-.12*y)**2-1.8*(y-.25)**2);
    const glint=215*panel**7+180*slash**8+185*sat(.25*x+.24*y+.938*z)**90;
    const sky=sat((y+.14)*2.2)*(.35+.65*sat(z));
    const light=(.51+.72*key+.22*sky+.18*sat(z))*(1-.32*steel);
    const shine=(glint+24*sky)*(1-.76*ruby);
    let R=r*light*(1+.41*gold+.42*ruby)+shine+fresnel*(47+112*gold);
    let G=g*light*(1-.22*ruby)+shine*(1.04-.13*gold)+fresnel*103;
    let B=b*light*(1-.44*gold+.15*steel)+shine*(1.24-.71*gold)+fresnel*(178-131*gold);
    if(wing>0){
      // The reduced mesh folds the two faces of each wing very close
      // together. Keep the membrane crimson and the gold spars distinct.
      const membrane=wing*sat(1.4-gold*sat((g-54)/48)*1.5);
      R+=(106+.43*r+38*key+shine*.25-R)*membrane;
      G+=(8+.12*g+shine*.16-G)*membrane;
      B+=(24+.18*b+shine*.22-B)*membrane;
    }
    if(fore>.19 && side>.035){
      // Recessed amber eye lights sit just beneath the original brow.
      const a=(fore-.285)/.044,h=(up-.012+.22*(fore-.285))/.010;
      const d=a*a+h*h, socket=sat(2.7-d), ember=sat(1.4-d), halo=sat(1-d*.065)**4;
      R=R*(1-socket)+socket*36+ember*288+halo*107;
      G=G*(1-socket)+socket*8+ember**2*205+halo*31;
      B=B*(1-socket)+socket*10+ember**4*96;
    }
    pixels[o]=R; pixels[o+1]=G; pixels[o+2]=B;
  }
  function slime(o, x,y,z, red,green,blue) {
    // Two softboxes in view space and a warm reflection low on the shell.
    const inv=1/Math.sqrt(x*x+y*y+z*z+.00001);
    x*=inv; y*=inv; z*=inv;
    const front=Math.abs(z), f=1-front, fresnel=f*f;
    const key=sat(.91*y-.38*x+.22*z);
    const band=sat(1-4.2*(y-.56)*(y-.56)-.75*(x+.23)*(x+.23));
    const highlight=band**19;
    const spark=sat(.38*x+.24*y+.893*z)**72;
    const violet=sat(.52*x-.58*y+.63*z)**12;
    const glint=highlight*205+spark*250;
    const amber=sat((red-blue-6)/49)*sat((red-66)/70);
    const luma=sat((green*.62+blue*.38-19)/119);
    const gel=Math.max(0,(.48+key*.76)*luma);
    const edge=fresnel*(.35+.65*sat(.5+y-x));
    pixels[o]   = 7+gel*20+violet*195+edge*80+glint*.93+amber*225;
    pixels[o+1] = 13+gel*172+violet*29+edge*195+glint*1.24+amber*63;
    pixels[o+2] = 35+gel*134+violet*141+edge*162+glint*1.25-amber*34;
  }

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
      if (wet || dragon) {
        light[i]=nx; rim[i]=ny; normalZ[i]=nz;
        continue;
      }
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
        const gel = wet && k >= asset.gelStart;
        if (gel) {
          const nz = w*normalZ[i]+u*normalZ[j]+v*normalZ[m];
          const mag = Math.sqrt(l*l+edge*edge+nz*nz+.00001);
          const h = Math.max(0,(-l*.47+edge*.36+nz*.805)/mag);
          const shine = 290*h**18 + 93*(1-Math.abs(nz)/mag)**3;
          const back = Math.max(0,(l*.8-edge*.55)/mag);
          pixels[o] = 10+back*110+shine;
          pixels[o+1] = 145+back*145+shine;
          pixels[o+2] = 122+back*79+shine;
          pixels[o+3] = 184+back*70+shine;
        } else if (asset.ends && k >= asset.ends[0]) {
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
          const red=filtered(s,fx,fy), green=filtered(s+1,fx,fy), blue=filtered(s+2,fx,fy);
          if (wet) slime(o,l,edge,w*normalZ[i]+u*normalZ[j]+v*normalZ[m],red,green,blue);
          else if (dragon) scales(o,l,edge,w*normalZ[i]+u*normalZ[j]+v*normalZ[m],red,green,blue,
            w*points[3*i]+u*points[3*j]+v*points[3*m],
            w*points[3*i+1]+u*points[3*j+1]+v*points[3*m+1],
            Math.abs(w*points[3*i+2]+u*points[3*j+2]+v*points[3*m+2]));
          else {
            pixels[o] = red*l + edge*50;
            pixels[o+1] = green*l + edge*118;
            pixels[o+2] = blue*l + edge*180;
          }
        }
        if (!gel) pixels[o+3] = 255;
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
