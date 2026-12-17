// Test against an actual MV3 worker. Only this temporary copy may inject into
// the local test page. The browser profile is empty until we seed it here.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const folder = path.resolve("test-results/progress-fixture");
const options = process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {channel:"chromium"};

test("Cruiser, badges and distance stay together across tabs, reload and restart", async t => {
  fs.cpSync(path.resolve("extension"), folder, {recursive:true});
  const manifest = require("../extension/manifest.json");
  fs.writeFileSync(path.join(folder,"manifest.json"),
    JSON.stringify({...manifest, host_permissions:["http://127.0.0.1/*"]}));
  const profile = fs.mkdtempSync(path.resolve("test-results/progress-profile-"));
  let context, worker, site, id, url;
  const errors = [];
  async function boot() {
    context = await chromium.launchPersistentContext(profile, {
      ...options, headless:true, ignoreDefaultArgs:["--disable-extensions"],
      args:["--disable-extensions-except="+folder, "--load-extension="+folder]
    });
    site = context.pages()[0];
    site.setDefaultTimeout(6000);
    site.on("pageerror", e => errors.push(e.message));
    await site.route("http://127.0.0.1/**", r => r.fulfill({contentType:"text/html", body:"<main>Flight</main>"}));
    await site.goto("http://127.0.0.1/");
    worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker",{timeout:8000});
    id = await worker.evaluate(async () => (await chrome.tabs.query({active:true}))[0].id);
    url = new URL("hangar.html", worker.url()).href;
  }
  t.after(async () => { await context?.close(); });
  await boot();
  const launch = () => worker.evaluate(id => control(id,"launch","cruiser"),id);
  const totals = () => worker.evaluate(async () => (await chrome.storage.local.get("totals")).totals);
  await worker.evaluate(() => chrome.storage.local.set({
    ship:"cruiser",arrowsOnly:true,explore:false,
    totals:{distance:145000,landings:125,boost:10,shots:100}
  }));
  assert.equal(await launch(),"cruiser");
  const hangar = await context.newPage();
  hangar.setDefaultTimeout(6000);
  await hangar.goto(url+"?flight=cruiser");
  await hangar.locator(".flight-hud").waitFor();
  assert.equal(await hangar.textContent("h1"),"Cruiser");
  assert.equal(await hangar.locator("#badges .earned").count(),3);
  for (const page of [site,hangar]) {
    assert.equal(await page.locator(".level").textContent(),"LV 7");
    assert(await page.locator(".unlock").isHidden());
  }
  const first = await hangar.evaluate(() => flightBook.credit({distance:5100,shots:80,boost:6,landings:2}));
  assert.equal(first.levelUp,null);
  assert.deepEqual(first.unlocked,[]);
  const batch = await hangar.evaluate(() => Promise.all([1,2,3].map(() =>
    flightBook.credit({distance:18300,pets:1}))));
  assert.deepEqual(batch.flatMap(x=>x.unlocked),["Good Bot"]);
  assert.deepEqual(batch.filter(x=>x.levelUp).map(x=>x.levelUp.id),["battlecruiser"]);
  for (const page of [site,hangar]) {
    await page.locator(".level").filter({hasText:"LV 8"}).waitFor();
    assert(await page.locator(".unlock").isHidden());
  }
  assert.equal(await hangar.locator("#badges .earned").count(),4);
  assert.equal((await totals()).distance,205000);

  // Save during a held arrow, before landing or the periodic checkpoint.
  const flying = await context.newPage();
  await flying.route("http://127.0.0.1/**", r => r.fulfill({contentType:"text/html",body:"<main>Flight</main>"}));
  await flying.goto("http://127.0.0.1/second");
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true});
    await control(tab.id,"launch","cruiser");
  });
  await flying.locator(".flight-hud").waitFor({timeout:5000});
  await flying.keyboard.down("ArrowRight");
  await flying.waitForTimeout(480);
  assert.equal((await totals()).distance,205000);
  const saved = await hangar.evaluate(async () => {
    let receipt = null;
    // Intercept only the final reload so that storage can be inspected.
    chrome.runtime.reload = () => {receipt = chrome.storage.local.get("totals")};
    await reloadExtension();
    return receipt;
  });
  await flying.keyboard.up("ArrowRight");
  assert(saved?.totals.distance>205000,"the last partial flight must be on disk before reload");
  assert.equal(await site.locator(".flight-hud").count(),0);
  assert.equal(await hangar.locator(".flight-hud").count(),0);
  assert.equal(await flying.locator(".flight-hud").count(),0);
  await flying.close();
  await hangar.close();

  // Chrome's own reload control can invalidate a page without a warning.
  // The old page must give up keyboard control and cannot start a local book.
  assert.equal(await launch(),"cruiser");
  const prior = await totals();
  await worker.evaluate(tabId => chrome.scripting.executeScript({target:{tabId},func:()=>{
    window.addEventListener("probe-test",async()=>{
      const result = await flightBook.credit({distance:5100,pets:2,boost:6});
      document.body.dataset.receipt = JSON.stringify({result,connected:flightBook.connected()});
    },{once:true});
  }}),id);
  const closed = new Promise(resolve=>worker.once("close",resolve));
  await worker.evaluate(()=>{setTimeout(()=>chrome.runtime.reload(),100)});
  await closed;
  await site.evaluate(()=>window.dispatchEvent(new Event("probe-test")));
  await site.waitForFunction(()=>document.body.dataset.receipt);
  assert.deepEqual(await site.evaluate(()=>JSON.parse(document.body.dataset.receipt)),{result:null,connected:false});
  assert(await site.evaluate(()=>window.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft",cancelable:true}))));
  assert.equal(await site.locator(".flight-hud").count(),0);
  await context.close();

  await boot();
  assert.deepEqual(await totals(),prior);
  assert.equal(await launch(),"cruiser");
  assert.equal(await site.locator(".level").textContent(),"LV 8");
  assert(await site.locator(".unlock").isHidden());
  const log = await context.newPage();
  await log.goto(url+"?skins");
  await log.waitForSelector("#launch:enabled",{timeout:6000});
  assert.equal(await log.locator("#badges .earned").count(),4);
  assert.equal(await log.textContent("h1"),"Cruiser");
  assert.deepEqual(errors,[]);
});
