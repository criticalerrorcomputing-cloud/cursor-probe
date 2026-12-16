// Run with node --test tests/invasion.cjs. Only the disposable extension copy
// gets localhost access and the ability to advance the game clock for QA.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { chromium } = require("playwright");
const results = path.resolve("test-results");
const options = process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:"chromium"};

test("unmodified offline preview, game controls and return to flight", async t => {
 const browser=await chromium.launch({...options,headless:true});
 t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:780,height:720}});
 const errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 page.setDefaultTimeout(6000);
 await page.goto(require("node:url").pathToFileURL(path.resolve("extension/hangar.html")).href);
 await page.click("#launch");
 await page.click(".start-game");
 await page.locator(".ivPiece").first().waitFor();
 await page.keyboard.down("Space");
 await page.locator("#cec-invasion output").filter({hasText:/[1-9]/}).waitFor();
 await page.keyboard.up("Space");
 await page.click('[aria-label="Pause"]');
 await page.click(".ivGo");
 await page.keyboard.press("Escape");
 await page.locator(".start-game").waitFor();
 assert.equal(await page.locator("#cec-invasion").count(),0);
 await page.keyboard.press("ArrowRight");
 await page.keyboard.press("Escape");
 assert.equal(await page.locator(".flight-hud").count(),0);
 assert.deepEqual(errors,[]);
});

const simulate = `
 globalThis.simulate = cmd => {
  cancelAnimationFrame(loop)
  const run = seconds => {
   for(let i=0;i<Math.round(seconds*90);i++)step(1/90)
  }
  const hit = () => {
   const a=rocks[0]
   if(a){
    shots.push({x:a.x,y:a.y,vx:1,vy:0,life:.1})
    stats.shots++
   }
   spawnWait=0
   step(1/90)
  }
  if(cmd==='freeze'){
   invulnerable=999;keys.clear();shots.length=0
   Object.assign(P,{vx:0,vy:0,x:W*.36,y:H*.73,aim:-1.05})
  }
  if(cmd==='page')run(3.7)
  if(cmd==='holdLast'){
   for(let i=0;i<300 && (remaining||rocks.length!==1||!rocks[0].fragment);i++)hit()
   run(2.5)
  }
  if(cmd==='fracture')run(3.2)
  if(cmd==='clear'){
   for(let i=0;i<300 && !intermission && !rocks[0]?.boss;i++)hit()
  }
  if(cmd==='case')run(rocks[0].arrival*.91)
  if(cmd==='transform')run(rocks[0].arrival-rocks[0].age+1.9)
  if(cmd==='engage')run(rocks[0].intro-rocks[0].age-.74)
  if(cmd==='fight')run(1.45)
  if(cmd==='attack')run(rocks[0].final?1.72:4.5)
  if(cmd==='defeat'){
   for(let i=0;i<50&&rocks[0]?.boss;i++)hit()
  }
  if(cmd==='next')run(2.25)
  if(cmd==='lose'){
   for(let i=0;i<3;i++){invulnerable=0;damagePilot()}
  }
  paint()
  return {...ui.dataset,phase,wave,score,stats,health,paused,ended,cracked,
   words:[...wordMask].map(range=>range.toString()),lastFragment:!!rocks[0]?.fragment,
   nonForeground:siteParts.filter(p=>!p.range&&!p.img&&!p.el.matches('button')).length,
   objects:stolen.size,masked:CSS.highlights.has(liftId),
   parts:siteParts.length,loading:conversion?.loading,failed:conversion?.failed,
   frames:conversion?.bounds?.length,yaw:conversion?.model?.pose.yaw,
   bolts:bolts.length,angle:P.aim,thrust:P.thrust,active:rocks.length}
 }
`;

const fixture = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#111329;color:white;font-family:Arial}
header{padding:25px 6%;font-size:24px;background:#212446;color:#6ef2ff}
main{width:88%;margin:auto}h1{font:64px Impact;margin:25px 0;position:relative;z-index:3}
section{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}
article{background:#292c52;padding:20px;margin-bottom:12px;border-radius:12px}
h2{font:28px Impact;color:#83e8ff}button{border:none;background:#dc236a;color:#fff;font:bold 17px Arial;padding:14px 30px}
</style><header>CEC &nbsp; / &nbsp; FLIGHT SYSTEMS</header>
<main><h1>EXPLORE THE FLEET</h1><section>`+
 ["Destroyer","Titan","Cruiser","Dreadnaught","Battlecruiser","Probe"].map((name,i)=>
 `<article><svg viewBox="0 0 300 78"><path fill="${i%2?"#f267ac":"#36bced"}" d="M0 60L124 9L300 32L118 71Z"/></svg>
 <h2>${name}</h2><p>Series 0${i+1} · Critical Error Computing</p><button>View specs</button></article>`).join("")+
 `</section><form><input value="keep this"></form></main>`;

test("page breakup, PC arrivals, six live bosses, endless waves, replay and cleanup", async t => {
 const folder=path.join(results,"invasion-fixture");
 fs.cpSync(path.resolve("extension"),folder,{recursive:true});
 const manifest=require("../extension/manifest.json");
 assert(!manifest.host_permissions);
 fs.writeFileSync(path.join(folder,"manifest.json"),JSON.stringify({...manifest,host_permissions:["http://127.0.0.1/*"]}));
 const flight=path.join(folder,"flight.js");
 fs.writeFileSync(flight,fs.readFileSync(flight,"utf8").replace(" on(signal,'abort',quit)",s=>simulate+s));
 const context=await chromium.launchPersistentContext("",{...options,headless:true,
  ignoreDefaultArgs:["--disable-extensions"],viewport:{width:1280,height:800},
  args:["--disable-extensions-except="+folder,"--load-extension="+folder]});
 t.after(()=>context.close());
 const page=context.pages()[0], errors=[];
 page.on("pageerror",e=>{console.log(e.stack.slice(0,450)); errors.push(e.message)});
 page.setDefaultTimeout(5000);
 const worker=context.serviceWorkers()[0]||await context.waitForEvent("serviceworker");
 await page.route("http://127.0.0.1/**",r=>r.fulfill({contentType:"text/html",body:fixture,
  headers:{"Content-Security-Policy":"script-src 'none'; require-trusted-types-for 'script'"}}));
 await page.goto("http://127.0.0.1/");
 const id=await worker.evaluate(async()=> (await chrome.tabs.query({active:true}))[0].id);
 const invoke=cmd=>worker.evaluate(([id,cmd])=>control(id,cmd,"probe"),[id,cmd]);
 const sim=cmd=>worker.evaluate(async ([tabId,cmd])=>{
  const [r]=await chrome.scripting.executeScript({target:{tabId},func:action=>{
   try{return globalThis.simulate(action)}catch(e){return {error:e.stack.slice(0,400)}}
  },args:[cmd]});
  if(!r?.result||r.result.error)throw Error(r?.result?.error||"Missing simulator");
  return r.result;
 },[id,cmd]);
 const snap=name=>page.screenshot({path:path.join(results,"invasion-"+name+".png")});
 const start=page.locator(".start-game"),ui=page.locator("#cec-invasion");
 assert.equal(await invoke("launch"),"probe");
 await start.click();
 await ui.waitFor();
 await page.locator(".ivPiece").first().waitFor();
 assert.equal(await page.locator('.ivPiece').first().getAttribute('data-kind'),'word');
 assert.equal(await page.locator('.ivBreach').count(),0);
 await page.keyboard.press("p");
 assert.equal(await page.locator(".ivPanel h2").textContent(),"Paused");
 await page.keyboard.press("p");
 await page.keyboard.down("ArrowRight");
 await page.keyboard.down("ArrowUp");
 await page.keyboard.down("Shift");
 await page.keyboard.down("Space");
 await page.waitForTimeout(160);
 const flightState=await sim("state");
 assert.equal(flightState.nonForeground,0);
 assert(flightState.masked&&flightState.words.length>0);
 assert(flightState.words.every(word=>["EXPLORE","THE","FLEET"].includes(word)));
 assert.equal(flightState.objects,0);
 assert(flightState.stats.shots>0 && flightState.angle>-Math.PI/2 && flightState.thrust>0);
 for(const key of ["ArrowRight","ArrowUp","Shift","Space"])await page.keyboard.up(key);
 await sim("freeze");
 await sim("page");
 await snap("page");
 const names=["Destroyer","Titan","Cruiser","Dreadnaught","Battlecruiser","Big Titan"];
 for(const [i,name] of names.entries()){
  if(i===4){
   const last=await sim("holdLast");
   assert(last.lastFragment && last.active===1 && last.parts===0);
   assert.equal(last.phase,"site");
   assert.equal(last.boss,undefined);
   assert.equal(last.cracked,0);
  }
  let state=await sim("clear");
  assert.equal(state.cracked,0);
  assert.equal(state.nonForeground,0);
  if(i===5){
   assert.equal(state.parts,0);
   assert.equal(state.objects,12);
   assert(state.words.includes("Destroyer")&&state.words.includes("Probe"));
   assert.equal(state.stats.parts,state.words.length+state.objects);
  }
  assert.equal(state.boss,name,JSON.stringify(state));
  for(let n=0;n<100&&state.loading;n++){
   await page.waitForTimeout(50);
   state=await sim("state");
  }
  assert.equal(state.failed,undefined,JSON.stringify(state));
  assert.equal(state.frames,72);
  assert.equal((await sim("case")).bossStage,"arrival");
  await snap(i+"-pc");
  assert.equal((await sim("transform")).bossStage,"transform");
  await snap(i+"-mid");
  assert.equal((await sim("engage")).bossStage,"engage");
  const ship=await sim("fight");
  assert.equal(ship.bossStage,"combat");
  assert.equal(ship.bossModel,i===5?"titan":name.toLowerCase());
  await snap(i+"-3d");
  const attack=await sim("attack");
  assert(Math.abs(attack.yaw-ship.yaw)>.001);
  if(i===5){
   assert(attack.bolts>0);
   await snap("final");
  }
  state=await sim("defeat");
  assert.equal(state.cracked,0);
  assert.equal(state.stats.bosses,i+1);
  assert.equal(state.boss,undefined);
  console.log(name,state.score,state.stats.armorHits);
  await sim("next");
 }
 const shards=await sim("state");
 assert.equal(shards.phase,"shards");
 assert.equal(shards.parts,0);
 assert(shards.stats.parts>=24 && shards.stats.fragments>=2*shards.stats.parts);
 assert((await sim("fracture")).cracked>0);
 await snap("shards");
 for(let i=0;i<4;i++){await sim("clear");await sim("next")}
 const endless=await sim("state");
 assert.equal(endless.phase,"errors");
 assert.equal(endless.cracked,72);
 await sim("clear");
 const lost=await sim("lose");
 assert(lost.ended&&!lost.masked&&lost.objects===0);
 assert.equal(await page.evaluate(()=>document.body.getAnimations({subtree:true}).length),0);
 await page.click(".ivGo");
 await page.locator(".ivPiece").first().waitFor();
 await page.keyboard.press("Escape");
 await start.waitFor();
 assert.equal(await ui.count(),0);
 await page.evaluate(()=>{
  document.body.style.background="white";
  document.body.style.color="black";
  for(const card of document.querySelectorAll("article"))card.style.background="#ecf4fc";
 });
 await start.click();
 await sim("freeze");
 await sim("page");
 await snap("light");
 await page.setViewportSize({width:900,height:620});
 await page.click('[aria-label="Exit game"]');
 assert.equal(await ui.count(),0);
 assert.equal(await page.evaluate(()=>[...CSS.highlights.keys()].filter(k=>k.startsWith("cec-lift-")).length),0);
 assert.equal(await page.locator("h1").innerText(),"EXPLORE THE FLEET");
 assert.equal(await page.evaluate(()=>document.body.getAnimations({subtree:true}).length),0);
 assert.equal(await page.locator("input").inputValue(),"keep this");
 assert.equal(await page.locator("article").count(),6);
 await page.setViewportSize({width:420,height:625});
 await page.emulateMedia({reducedMotion:"reduce"});
 await page.reload();
 await invoke("launch");
 await start.click();
 await ui.waitFor();
 await page.locator(".ivPiece").first().waitFor();
 await snap("small");
 await invoke("toggle");
 assert.equal(await ui.count(),0);
 assert.equal(await page.locator(".flight-hud").count(),0);
 // An empty foreground must go straight to its encounter, never substitute
 // pieces of plain background just to populate a wave.
 await page.evaluate(()=>document.body.replaceChildren());
 await invoke("launch");
 await start.click();
 await ui.waitFor();
 const empty=await sim("clear");
 assert.equal(empty.boss,"Destroyer");
 assert.equal(empty.stats.parts,0);
 assert.equal(empty.cracked,0);
 await page.keyboard.press("Escape");
 await start.waitFor();
 await invoke("toggle");
 assert.deepEqual(errors,[]);
});
