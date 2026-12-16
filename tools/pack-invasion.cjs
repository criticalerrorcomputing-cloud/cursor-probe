// Repack CEC's existing transparent showroom animation frames. Run after
// pack.cjs with the local showroom assets directory as the only argument.
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const dir = process.argv[2];
const models = path.join(__dirname, "../extension/models");
const bosses = ["destroyer", "titan", "cruiser", "dreadnaught", "battlecruiser"];
const columns = 9, rows = 8, width = 384, height = 216;
sharp.concurrency(3);

async function pack(key) {
  const input = path.join(dir, key+"-transform-sm.webp");
  const animation = sharp(input,{animated:true});
  const {pages} = await animation.metadata();
  const frames = await animation.resize(width,height,{fit:"fill"}).ensureAlpha().raw().toBuffer();
  const bytes = width*height*4;
  if (!pages || frames.length !== bytes*pages) throw Error("Unexpected frame format for "+key);
  const sheet = Buffer.alloc(bytes*rows*columns);
  const bounds = [];
  for (let i=0; i<rows*columns; i++) {
    const frame = Math.round(i*(pages-1)/(columns*rows-1));
    let left=width, right=0, top=height, bottom=0;
    for (let y=0; y<height; y++) {
      const start=frame*bytes+y*width*4;
      const dest=((Math.floor(i/columns)*height+y)*columns+i%columns)*width*4;
      frames.copy(sheet,dest,start,start+width*4);
      for (let x=0; x<width; x++) if(frames[start+x*4+3]>40) {
        left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
      }
    }
    bounds.push([left,top,right-left+1,bottom-top+1]);
  }
  const webp = await sharp(sheet,{raw:{width:width*columns,height:height*rows,channels:4}})
    .webp({quality:82,alphaQuality:83,effort:4}).toBuffer();
  const file = path.join(models,key+".js");
  const source = fs.readFileSync(file,"utf8");
  const asset = JSON.parse(source.slice(source.indexOf("{"),source.lastIndexOf("}")+1));
  if(asset.id!==key || asset.skin) throw Error("Wrong model");
  asset.conversion = {width,height,columns,bounds,webp:webp.toString("base64")};
  const js = "globalThis.cursorProbeAsset = "+JSON.stringify(asset)+";\n";
  if (js.length>4*1024*1024) throw Error("Too large for the existing updater");
  fs.writeFileSync(file, js);
  console.log(key, js.length, bounds[0], bounds.at(-1));
}
(async()=>{for (const name of bosses) await pack(name)})();
