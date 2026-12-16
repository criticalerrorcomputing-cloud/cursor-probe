// Run from the repository root with Playwright and Chromium / Chrome for Testing.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
const { test } = require("node:test");

const source = path.resolve("extension");
const results = path.resolve("test-results");
fs.mkdirSync(results, { recursive: true });
const browserOptions = process.env.CHROME_PATH ?
  { executablePath: process.env.CHROME_PATH } : { channel: "chromium" };

test("unpacked extension on a local page", async t => {
  // A headless test cannot press the browser toolbar to grant activeTab.
  // Give only this disposable copy permission for the intercepted fixture.
  const folder = path.join(results, "fixture");
  fs.cpSync(source, folder, { recursive: true });
  const manifest = require("../extension/manifest.json");
  assert.deepEqual(manifest.permissions, ["activeTab","scripting","storage"]);
  assert(!manifest.host_permissions);
  fs.writeFileSync(path.join(folder, "manifest.json"),
    JSON.stringify({ ...manifest, host_permissions: ["http://127.0.0.1/*"] }));
  const context = await chromium.launchPersistentContext("", {
    ...browserOptions, headless: true, ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--disable-extensions-except="+folder, "--load-extension="+folder],
    viewport: { width: 1100, height: 700 }
  });
  t.after(() => context.close());
  const page = context.pages()[0];
  page.setDefaultTimeout(5000);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 6000 });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("http://127.0.0.1/**", r => r.fulfill({ contentType: "text/html",
    body: '<!doctype html><style>body{background:#19162a;height:300vh}button{position:fixed;left:45%;top:46%;width:10%;height:8%}</style><button>Test target</button><input value="test">'
  }));
  await page.goto("http://127.0.0.1/");
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({active:true}))[0].id);
  const invoke = (command, ship) => worker.evaluate(([id, cmd, name]) => control(id, cmd, name), [tabId, command, ship]);
  assert.equal(await invoke("status"), null);
  const commands = await worker.evaluate(() => chrome.commands.getAll());
  assert.equal(await invoke("toggle","titan"),"probe");
  assert.equal(await invoke("toggle"),null);
  assert(commands.find(cmd => cmd.name === "toggle-flight").shortcut, "Shortcut wasn't registered");
  // Exercise the real popup, including its message to the extension worker.
  await worker.evaluate(() => chrome.action.openPopup());
  const client = await context.newCDPSession(page);
  // openPopup resolves when the window opens, before its document loads.
  await page.waitForTimeout(600);
  const { targetInfos } = await client.send("Target.getTargets");
  const { targetId } = targetInfos.find(info => info.url.endsWith("/hangar.html"));
  const { sessionId } = await client.send("Target.attachToTarget", {targetId});
  const expression = `(function launchWhenReady() {
    const button = document.querySelector("#launch:enabled");
    if (button) button.click();
    else setTimeout(launchWhenReady, 30);
  })()`;
  await client.send("Target.sendMessageToTarget", {
    sessionId, message: JSON.stringify({id: 1, method: "Runtime.evaluate", params: {expression}})
  });
  const aim = page.locator(".aim"), ship = page.locator(".ship");
  const label = page.locator(".label");
  const center = async locator => {
    const box = await locator.boundingBox();
    return [box.x + box.width/2, box.y + box.height/2];
  };
  await label.waitFor();
  assert.equal(await invoke("status"), "probe");
  assert.equal(await page.locator(".level-bar .level").textContent(), "LV 1");
  assert.equal(await page.locator(".next-ship").textContent(), "Fighter");
  assert(await page.locator(".unlock").isHidden());
  assert.equal(await label.textContent(), "Target Locked");
  assert(await page.locator(".bracket").isVisible());
  assert.deepEqual(await center(aim), [550,350]);
  assert(await page.evaluate(() => document.elementFromPoint(550,350).tagName === "BUTTON"));
  await page.waitForTimeout(1400);
  assert.deepEqual(await center(ship), [550,350]);
  await worker.evaluate(() => chrome.storage.local.set({wingmen:true}));
  await page.locator(".wing:visible").nth(1).waitFor();
  assert.equal(await page.locator(".wing:visible").count(), 2);
  await worker.evaluate(() => chrome.storage.local.set({wingmen:false}));
  await page.locator(".wing").first().waitFor({state:"hidden"});
  // Apply Explore to an already-running content script. The mouse remains
  // usable for the website, including clicks directly underneath the ship.
  await worker.evaluate(() => chrome.storage.local.set({arrowsOnly:true}));
  await page.waitForTimeout(80);
  await page.mouse.move(950,500);
  await page.waitForTimeout(220);
  assert.deepEqual(await center(aim), [950,500]);
  assert.deepEqual(await center(ship), [550,350]);
  assert.equal(await page.locator(".bracket").isVisible(),false);
  await page.evaluate(() => {
    window.targetClicks = 0;
    document.querySelector("button").onclick = () => window.targetClicks++;
  });
  await page.mouse.click(550,350);
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "BUTTON");
  assert.equal(await page.evaluate(() => targetClicks),1);
  // Grab off-center and drag the ship away from the button. An ordinary
  // movement afterwards should move only the sight back to that button.
  await page.mouse.move(559,355);
  await page.mouse.down();
  await page.mouse.move(789,225,{steps:8});
  await page.mouse.up();
  await page.mouse.move(550,350);
  await page.locator(".bracket").waitFor();
  assert.deepEqual(await center(ship),[780,220]);
  assert.deepEqual(await center(aim),[550,350]);
  assert.equal(await page.evaluate(() => targetClicks),1);
  await page.mouse.move(780,220);
  await page.mouse.down();
  await page.mouse.move(550,350,{steps:4});
  await page.mouse.up();
  await page.waitForTimeout(60);
  assert.equal(await page.evaluate(() => targetClicks),1);
  assert.deepEqual(await center(ship),[550,350]);
  await worker.evaluate(() => chrome.storage.local.set({arrowsOnly:false}));
  await page.waitForTimeout(80);
  await page.keyboard.down("ArrowRight");
  await label.waitFor({ state: "hidden" });
  await page.waitForTimeout(710);
  await page.keyboard.up("ArrowRight");
  await label.waitFor();
  const locked = await center(aim);
  const before = await center(ship);
  assert(locked[0] - before[0] > 125, "Lock must happen before landing");
  await page.screenshot({path:path.join(results,"chasing.png")});
  await page.waitForTimeout(1100);
  const parked = await center(ship);
  assert.deepEqual(parked, locked);
  await page.waitForTimeout(300);
  assert.deepEqual(await center(ship), parked);
  assert.deepEqual(await center(aim), locked);
  // Mouse motion takes back control. Lock on the new point before arrival.
  await page.mouse.move(560,350);
  await label.waitFor({ state: "hidden" });
  await label.waitFor();
  assert.deepEqual(await center(aim), [560,350]);
  assert((await center(ship))[0] > 600);
  await page.waitForTimeout(1700);
  assert.deepEqual(await center(ship), [560,350]);
  assert(await page.evaluate(() => document.elementFromPoint(560,350).tagName === "BUTTON"));
  await page.mouse.click(560,350);
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "BUTTON");
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(80);
  assert.equal((await center(aim))[1], 346);
  await page.focus("input");
  const location = await center(aim);
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(80);
  assert.deepEqual(await center(aim), location);
  assert.equal(await page.locator("input").evaluate(el => el.selectionStart), 1);
  await page.keyboard.down("ShiftLeft");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.up("ShiftLeft");
  await page.keyboard.press("Space");
  assert.equal(await page.inputValue("input"), "t st");
  assert.equal(await page.locator(".pulse").count(), 0);
  await page.locator("input").evaluate(el => el.blur());
  await page.keyboard.down("ArrowUp");
  await page.keyboard.down("ArrowLeft");
  await page.waitForTimeout(400);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await label.waitFor();
  const released = await center(aim);
  assert(released[0] < location[0] && released[1] < location[1]);
  await page.waitForTimeout(90);
  assert.deepEqual(await center(aim), released);
  await page.keyboard.up("ArrowUp");
  await page.keyboard.up("ArrowLeft");
  await page.setViewportSize({ width: 390, height: 280 });
  await page.waitForTimeout(120);
  const box = await label.boundingBox();
  assert(box.x >= 0 && box.x+box.width <= 390 && box.y >= 0 && box.y+box.height <= 280);
  assert.equal(await page.evaluate(() => scrollY), 0);
  await page.evaluate(() => {
    document.body.style.width = "300vw";
    document.documentElement.style.scrollBehavior = "smooth";
    const panel = document.createElement("div");
    panel.id = "panel";
    panel.style.cssText = "position:fixed;right:0;bottom:0;width:140px;height:140px;overflow:auto";
    panel.innerHTML = '<div style="height:310px;width:310px"></div>';
    document.body.append(panel);
  });
  // Mouse proximity alone must never trigger scrolling.
  await page.mouse.move(387,277);
  await page.waitForTimeout(350);
  const offsets = () => page.evaluate(() => [scrollX,scrollY,panel.scrollLeft,panel.scrollTop]);
  assert.deepEqual(await offsets(),[0,0,0,0]);
  await page.keyboard.down("ArrowRight");
  await page.keyboard.down("ArrowDown");
  await page.waitForFunction(() => panel.scrollLeft > 10 && panel.scrollTop > 10);
  assert.deepEqual((await offsets()).slice(0,2),[0,0]);
  await page.waitForFunction(() => scrollX > 45 && scrollY > 45);
  await page.keyboard.up("ArrowRight");
  await page.keyboard.up("ArrowDown");
  const paused = await offsets();
  assert.deepEqual(paused.slice(2),[170,170]);
  await page.waitForTimeout(180);
  assert.deepEqual(await offsets(),paused);
  await page.mouse.move(2,2);
  await page.waitForTimeout(200);
  assert.deepEqual(await offsets(),paused);
  await page.keyboard.down("ArrowUp");
  await page.keyboard.down("ArrowLeft");
  await page.waitForFunction(() => scrollX === 0 && scrollY === 0);
  await page.keyboard.up("ArrowLeft");
  await page.keyboard.up("ArrowUp");
  await page.keyboard.press("Escape");
  assert.equal(await invoke("status"), null);
  assert.equal(await ship.count(), 0);
  assert(await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }))));
  const ids = await worker.evaluate(() => Object.keys(fleet));
  await worker.evaluate(async () => {
    const {totals} = await chrome.storage.local.get("totals");
    await chrome.storage.local.set({totals:{...totals,distance:550000}});
  });
  for (const id of ids) {
    assert.equal(await invoke("launch", id), id);
    assert.equal(await ship.count(), 1);
    assert(await ship.evaluate(c => {
      const rgba = c.getContext("2d").getImageData(0,0,c.width,c.height).data;
      return rgba.filter((v,i) => i%4 === 3 && v > 0).length > 500;
    }), id + " has no visible pixels");
  }
  assert.equal(await invoke("toggle"), null);
  assert.equal(await ship.count(), 0);
  const settings = await context.newPage();
  await settings.goto(new URL("hangar.html?skins=1", worker.url()).href);
  await settings.waitForSelector("#launch:enabled");
  await settings.locator("#speed").fill("1.75");
  await settings.uncheck("#explore");
  await settings.click("#arrowsOnly");
  await settings.reload();
  await settings.waitForSelector("#launch:enabled");
  assert.equal(await settings.getAttribute("#arrowsOnly","aria-pressed"), "true");
  assert(await settings.isDisabled("#explore"));
  await settings.click("#follow");
  assert(await settings.isEnabled("#explore"));
  assert.equal(await settings.inputValue("#speed"), "1.75");
  assert.equal(await settings.isChecked("#explore"), false);
  await settings.check("#wingmen");
  await settings.click("#prev");
  await settings.waitForSelector("#launch:enabled");
  assert.equal(await settings.locator("#pet").isVisible(),false);
  await settings.click("#next");
  await settings.waitForSelector("#launch:enabled");
  await settings.click("#pet");
  await settings.click("#log");
  await settings.locator("#badges .earned").filter({hasText:"Good Bot"}).waitFor();
  assert((await settings.locator("main").boundingBox()).height <= 600);
  await settings.reload();
  await settings.waitForSelector("#launch:enabled");
  assert(await settings.isChecked("#wingmen"));
  await settings.click("#log");
  const badges = settings.locator("#badges .earned");
  assert.match(await badges.allInnerTexts().then(s => s.join(" ")),/First Contact/);
  assert.match(await badges.allInnerTexts().then(s => s.join(" ")),/Good Bot/);
  await settings.click("#return");
  const prior = await worker.evaluate(async () => (await chrome.storage.local.get("totals")).totals);
  const awards = await settings.evaluate(() => Promise.all([1,2,3].map(() =>
    flightBook.credit({shots:20, ignored:"example"}))));
  const after = await worker.evaluate(async () => (await chrome.storage.local.get("totals")).totals);
  assert.equal(after.shots-prior.shots,60);
  assert.deepEqual(awards.flatMap(a => a.unlocked),["Light Show"]);
  assert(!Object.hasOwn(after,"ignored"));
  await settings.setInputFiles("#file", {
    name:"bad.cecskin.json", mimeType:"application/json", buffer:Buffer.alloc(310229, 65)
  });
  await settings.getByText(/Unrecognized skin/).waitFor();
  assert.equal(await worker.evaluate(async () => (await chrome.storage.local.get("christmas")).christmas), undefined);
  if (process.env.CEC_CHRISTMAS) {
    await settings.setInputFiles("#file", process.env.CEC_CHRISTMAS);
    await settings.getByText(/Saved!/).waitFor();
    await settings.reload();
    await settings.waitForSelector("#launch:enabled");
    assert.equal(await settings.textContent("h1"), "Christmas Probe");
    await settings.click("#launch");
    await settings.locator(".ship").waitFor();
    assert.equal(await settings.evaluate(() => cursorProbe.active()), "christmas");
    assert.equal(await invoke("launch", "christmas"), "christmas");
    assert.equal(await ship.evaluate(c => c.width), 280);
    assert.equal(await invoke("toggle"), null);
    const owned = await context.newPage();
    await owned.goto(new URL("hangar.html", worker.url()).href);
    await owned.waitForSelector("#launch:enabled");
    await owned.click("#next");
    await owned.waitForSelector("#launch:enabled");
    await owned.click("#skins");
    await owned.click("#collection");
    assert.equal(await owned.locator(".skin-card").count(),1);
    await owned.click(".skin-card[data-skin=christmas]");
    assert.equal(await owned.textContent("#buy"), "Use Christmas Probe");
    await owned.click("#buy");
    await owned.waitForSelector("#launch:enabled");
    assert.equal(await owned.textContent("h1"), "Christmas Probe");
    console.log("Verified Christmas file import, persistence, preview and website launch");
  }
  if (process.env.CEC_SKINS) {
    await worker.evaluate(async () => {
      const {totals} = await chrome.storage.local.get("totals");
      await chrome.storage.local.set({totals:{...totals,distance:0}});
    });
    const skins = ["dragon","alien","police","neo-cyberpunk","commoditizer-fighter","commoditizer-titan"];
    for (const id of skins) {
      const pack = path.join(process.env.CEC_SKINS,id+".cecskin.json");
      if (id === "dragon") {
        const altered = fs.readFileSync(pack);
        altered[altered.length-6] ^= 1;
        await settings.setInputFiles("#file",{name:"altered.json",mimeType:"application/json",buffer:altered});
        await settings.getByText(/Unrecognized skin/).waitFor();
      }
      await settings.setInputFiles("#file",pack);
      await settings.waitForFunction(id => document.querySelector("h1").textContent === skinStore[id].name &&
        !document.querySelector("#launch").disabled,id);
      assert.equal(await invoke("launch",id),id);
      assert.equal(await ship.count(),1);
    }
    assert.equal(await invoke("toggle"),null);
    await settings.reload();
    await settings.waitForSelector("#launch:enabled");
    assert.equal(await settings.textContent("h1"),"Commoditizer Titan");
    const fresh = await context.newPage();
    await fresh.goto(new URL("hangar.html",worker.url()).href);
    await fresh.waitForSelector("#launch:enabled");
    await fresh.click("#skins");
    for(const id of skins){
      const card = fresh.locator(".skin-card[data-skin="+id+"]");
      assert.equal(await card.locator("b").textContent(),"Owned");
      await card.click();
      await fresh.click("#buy");
      await fresh.waitForSelector("#launch:enabled");
      assert.equal(await fresh.textContent("h1"),await fresh.evaluate(id=>skinStore[id].name,id));
      await fresh.click("#skins");
    }
    console.log("Verified six additional skin files, rejection of altered data, website launch and persistence");
  }
  assert.deepEqual(errors, []);
  console.log("Launched and switched", ids.length, "ships");
});

test("pilot levels carry over, gate previews and unlock only base hulls", async t => {
  const context = await chromium.launchPersistentContext("", {
    ...browserOptions, headless:true, ignoreDefaultArgs:["--disable-extensions"],
    args:["--disable-extensions-except="+source, "--load-extension="+source]
  });
  t.after(() => context.close());
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const page = context.pages()[0];
  page.setDefaultTimeout(5000);
  const url = new URL("hangar.html",worker.url()).href;
  await worker.evaluate(() => chrome.storage.local.set({ship:"titan",totals:{distance:4999}}));
  await page.goto(url);
  await page.waitForSelector("#launch:enabled");
  assert.equal(await page.textContent("h1"),"Probe");
  await page.click("#next");
  await page.waitForSelector("#launch.locked");
  assert.match(await page.textContent(".meter"),/1 px to Fighter/);
  assert.equal(await page.evaluate(async () => (await chrome.storage.local.get("ship")).ship),"probe");
  assert.deepEqual(await page.evaluate(async () => (await flightBook.credit({distance:1})).levelUp),
    {id:"fighter",level:2,distance:5000});
  await page.waitForSelector("#launch:enabled");
  assert.match(await page.textContent("#log"),/Lv 2/);
  await page.goto(url+"?flight=titan");
  await page.locator(".ship").waitFor();
  assert.equal(await page.evaluate(() => cursorProbe.active()),"probe");
  assert(await worker.evaluate(() => pilotRanks.length === 11 && pilotRanks.every(({id,distance,level}) =>
    canFly(id,{distance}) && (!distance || !canFly(id,{distance:distance-1})) &&
    pilotRank({distance}).level === level && !canFly("dragon",{distance}))));
  await page.goto(url+"?flight=fighter");
  await page.locator(".ship").waitFor();
  assert.equal(await page.evaluate(() => cursorProbe.active()),"fighter");
});

test("live level bar, dragging, one unlock on crossing, click-through, max level and cleanup", async t => {
  const context = await chromium.launchPersistentContext("", {
    ...browserOptions, headless:true, ignoreDefaultArgs:["--disable-extensions"],
    args:["--disable-extensions-except="+source, "--load-extension="+source],
    viewport:{width:1100,height:700}
  });
  t.after(() => context.close());
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const page = context.pages()[0];
  page.setDefaultTimeout(5000);
  const setDistance = distance => worker.evaluate(distance => chrome.storage.local.set({
    totals:{distance,landings:1},arrowsOnly:true,explore:false
  }),distance);
  await setDistance(4900);
  await page.goto(new URL("hangar.html?flight=probe",worker.url()).href);
  const bar = page.locator(".level-bar"), panel = page.locator(".unlock");
  await bar.waitFor();
  const box = await bar.boundingBox();
  assert.equal(box.x,15);
  assert.equal(box.y+box.height,685);
  assert.equal(await bar.locator(".percent").textContent(),"98%");
  assert(await panel.isHidden());
  await page.keyboard.down("ArrowRight");
  await bar.locator(".percent").filter({hasText:"99%"}).waitFor();
  await panel.waitFor();
  await page.keyboard.up("ArrowRight");
  assert.equal(await panel.locator(".hull").textContent(),"Fighter");
  assert.equal(await bar.locator(".level").textContent(),"LV 2");
  assert.equal(await bar.locator(".next-ship").textContent(),"Red Leader");
  assert.equal(await page.evaluate(() => cursorProbe.active()),"probe");
  await panel.locator("img").evaluate(el => el.decode());
  assert((await panel.locator(".spark").count()) > 0);
  await page.waitForTimeout(365);
  await page.setViewportSize({width:1100,height:1200});
  await page.waitForFunction(() => innerHeight === 1200);
  await page.screenshot({path:path.join(results,"level-up.png"),clip:{x:0,y:935,width:380,height:265}});
  await page.setViewportSize({width:1100,height:700});
  await page.waitForFunction(() => innerHeight === 700);
  await page.evaluate(() => {
    const target = document.createElement("button");
    target.style.cssText="position:fixed;bottom:0;left:0;width:300px;height:200px";
    target.onclick = () => window.hudClicks++;
    window.hudClicks = 0;
    document.body.append(target);
  });
  await page.mouse.click(110,665);
  await page.mouse.click(103,605);
  assert.equal(await page.evaluate(() => window.hudClicks),2);
  const dragBy = async (x,y,dx,dy) => {
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:6});
    await page.mouse.up();
  };
  const dragCenter = async (target,dx,dy) => {
    const r = await target.boundingBox();
    await dragBy(Math.floor(r.x+r.width/2),Math.floor(r.y+r.height/2),dx,dy);
  };
  const pilot = await page.locator(".ship").boundingBox();
  await dragCenter(panel,340,-155);
  assert.deepEqual(await bar.boundingBox(),{...box,x:355,y:box.y-155});
  await dragCenter(bar,-100,-50);
  assert.deepEqual(await bar.boundingBox(),{...box,x:255,y:box.y-205});
  await dragCenter(bar.locator(".grip"),720,-455);
  const corner = await bar.boundingBox();
  assert.equal(corner.x+corner.width,1085);
  assert.equal(corner.y,15);
  const below = await panel.boundingBox();
  assert(below.y>corner.y+corner.height && below.x+below.width<=1085);
  assert.deepEqual(await page.locator(".ship").boundingBox(),pilot);
  assert.equal(await page.evaluate(() => window.hudClicks),2);
  await panel.waitFor({state:"hidden",timeout:6000});
  assert.deepEqual(await bar.boundingBox(),corner);
  await page.setViewportSize({width:640,height:420});
  const small = await bar.boundingBox();
  assert.equal(small.x+small.width,625);
  assert.equal(small.y,15);
  assert.equal(await panel.locator(".spark").count(),0);
  await setDistance(549998);
  await bar.locator(".level").filter({hasText:"LV 10"}).waitFor();
  assert(await panel.isHidden(), "a storage sync must not replay an unlock");
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.reload();
  await bar.waitFor();
  assert.deepEqual(await bar.boundingBox(),small);
  await page.keyboard.press("ArrowRight");
  await panel.waitFor();
  assert.equal(await panel.locator(".hull").textContent(),"Titan");
  assert.equal(await panel.locator(".spark").count(),0);
  assert.equal(await bar.locator(".percent").textContent(),"MAX");
  assert.equal(await bar.locator(".level").textContent(),"LV 11");
  assert.equal(await bar.locator(".fill").evaluate(el=>el.style.transform),"scaleX(1)");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".flight-hud").count(),0);
  await page.reload();
  await bar.waitFor();
  assert.equal(await bar.locator(".percent").textContent(),"MAX");
  assert(await panel.isHidden());
  // Follow mode also accepts the whole bar, without starting a ship drag.
  await page.click("#follow");
  await page.mouse.move(450,35);
  await page.waitForFunction(() => getComputedStyle(document.elementFromPoint(450,35)).cursor === "grab");
  await dragCenter(bar,-180,135);
  assert.deepEqual(await bar.boundingBox(),{...small,x:small.x-180,y:small.y+135});
  await page.mouse.move(560,210);
  await page.locator(".aim").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".flight-hud").count(),0);
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.elementFromPoint(450,35)).cursor),"grab");
});

test("skin previews stay local and Buy opens one available skin in the CEC cart", async t => {
  const context = await chromium.launchPersistentContext("", {
    ...browserOptions, headless:true, ignoreDefaultArgs:["--disable-extensions"],
    args:["--disable-extensions-except="+source, "--load-extension="+source],
    viewport:{width:320,height:600}
  });
  t.after(() => context.close());
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const page = context.pages()[0];
  page.setDefaultTimeout(5000);
  const listing = "https://www.criticalerrorcomputing.com/products/cursor-probe-christmas.js";
  const cart = "https://www.criticalerrorcomputing.com/cart/57648580493476:1?storefront=true";
  const calls = [];
  let item;
  await page.clock.setFixedTime(new Date("2026-12-31T23:59:00-06:00"));
  await context.route(/^https:\/\//, route => {
    const req = route.request();
    calls.push(req.url());
    if (req.url() !== listing) return route.abort();
    return route.fulfill({status:item ? 200 : 404,headers:{"Access-Control-Allow-Origin":"*"},
      json:{variants:item ? [item] : []}});
  });
  await page.goto(new URL("hangar.html", worker.url()).href);
  await page.waitForSelector("#launch:enabled");
  // Chrome can start tabs.create navigations before Playwright can intercept
  // them. Capture the exact destination without touching a shopper's cart.
  await page.evaluate(() => {
    window.destinations = [];
    chrome.tabs.create = async ({url}) => { window.destinations.push(url); };
  });
  assert((await page.locator("main").boundingBox()).height <= 600);
  await page.click("#skins");
  const portrait = page.locator("#portrait");
  assert.equal(await page.locator(".skin-card").count(),7);
  await page.click("#collection");
  assert.equal(await page.locator(".skin-card").count(),0);
  await page.click("#collection");
  assert((await page.locator("main").boundingBox()).height <= 600);
  const previews = new Set();
  for (const [id, tier, amount] of [
    ["dragon","Legendary","$2.49"],["alien","Legendary","$2.49"],
    ["neo-cyberpunk","Uncommon","$0.99"],["police","Uncommon","$0.99"],
    ["commoditizer-fighter","Common","$0.50"],["commoditizer-titan","Common","$0.50"]
  ]) {
    const card = page.locator(".skin-card[data-skin="+id+"]");
    assert.equal(await card.locator("b").textContent(),amount);
    await card.click();
    assert.equal(await page.textContent("#tier"),tier);
    assert.equal(await page.locator("#buy").isVisible(),false);
    assert.equal(await portrait.evaluate(el=>getComputedStyle(el).animationName),"turntable");
    previews.add(await portrait.evaluate(el=>getComputedStyle(el).backgroundImage));
    for(const angle of ["front","side"]) {
      await page.click(".views ."+angle);
      assert.equal(await portrait.getAttribute("data-skin"),id);
      assert(await portrait.evaluate((el,a)=>el.classList.contains(a),angle));
    }
    assert((await page.locator("main").boundingBox()).height <= 600);
    await page.click("#back");
  }
  assert.equal(previews.size,6);
  await page.click(".skin-card[data-skin=christmas]");
  assert.match(await page.textContent("#deadline"),/1m left/);
  assert(await portrait.evaluate(el => getComputedStyle(el).backgroundImage.startsWith('url("data:image/webp')));
  for (const angle of ["front","side"]) {
    await page.click(".views ."+angle);
    assert(await portrait.evaluate((el,angle) => el.classList.contains(angle),angle));
  }
  assert.deepEqual(calls, []);
  await page.click("#buy");
  await page.locator("#cart-status").filter({hasText:/Coming soon/}).waitFor();
  assert((await page.locator("main").boundingBox()).height <= 600);
  for (item of [{id:57648580493476,available:false,price:100},
    {id:1,available:true,price:100},{id:57648580493476,available:true,price:500}]) {
    await page.click("#buy");
    await page.waitForSelector("#buy:enabled");
    assert.match(await page.textContent("#cart-status"),/unavailable/);
  }
  assert.deepEqual(calls,Array(4).fill(listing));
  assert.deepEqual(await page.evaluate(() => destinations), []);
  item = {id:57648580493476,available:true,price:100};
  await page.click("#buy");
  await page.waitForSelector("#buy:enabled");
  item.price = 50;
  await page.click("#buy");
  await page.waitForSelector("#buy:enabled");
  assert.equal(await page.textContent("#buy"),"Buy · $0.50");
  assert.deepEqual(await page.evaluate(() => destinations), [cart]);
  await page.click("#buy");
  await page.waitForSelector("#buy:enabled");
  assert.deepEqual(calls.slice(4),[listing,listing,listing]);
  assert.deepEqual(await page.evaluate(() => destinations), [cart,cart]);
  await page.clock.setFixedTime(new Date("2027-01-01T00:00:00-06:00"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForSelector("#buy",{state:"hidden"});
  assert.match(await page.textContent("#deadline"),/Sale ended/);
  await page.evaluate(() => buySkin());
  assert.deepEqual(await page.evaluate(() => destinations), [cart,cart]);
});

async function trailColor(trail) {
  return trail.evaluate(c => {
    const pixels = c.getContext("2d").getImageData(0,0,c.width,c.height).data;
    let blue = 0, gold = 0;
    for (let i=0; i<pixels.length; i+=4) {
      if (pixels[i+3] <= 60) continue;
      if (pixels[i+2] > pixels[i]+60) blue++;
      if (pixels[i] > pixels[i+2]+60 && pixels[i+1] > 110) gold++;
    }
    return gold > 100 ? "gold" : blue > 100 ? "blue" : null;
  });
}

test("blue flight, with gold boost and fire only under arrow control", async t => {
  const browser = await chromium.launch({ ...browserOptions, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1300, height: 640 } });
  page.setDefaultTimeout(4000);
  await page.goto(pathToFileURL(path.join(source, "hangar.html")).href);
  await page.click("#launch");
  await page.locator(".ship").waitFor();
  const trail = page.locator(".boost"), shots = page.locator(".pulse");
  await page.evaluate(() => {
    document.activeElement.blur();
    window.pageSpaces = 0;
    document.addEventListener("keydown", e => {
      if (e.code === "Space") window.pageSpaces++;
    });
  });
  await page.keyboard.down("ShiftLeft");
  await page.mouse.move(650, 320);
  await page.keyboard.press("Space");
  assert.equal(await page.evaluate(() => pageSpaces), 1);
  assert.equal(await shots.count(), 0);
  await trail.waitFor();
  assert.equal(await trailColor(trail), "blue");
  await page.waitForTimeout(1500);
  // Shift can be held before steering, or pressed partway through flight.
  await page.keyboard.down("ArrowRight");
  await page.keyboard.down("Space");
  await trail.waitFor();
  await shots.nth(1).waitFor();
  await page.waitForTimeout(275);
  assert.equal(await trailColor(trail), "gold");
  assert.equal(await page.evaluate(() => pageSpaces), 1);
  await page.screenshot({ path: path.join(results, "boost.png") });
  await page.keyboard.down("ArrowUp");
  await page.waitForFunction(() => {
    const root = Array.from(document.querySelectorAll("div")).find(el => el.shadowRoot).shadowRoot;
    return Array.from(root.querySelectorAll(".pulse")).some(node => {
      const m = new DOMMatrix(node.style.transform);
      return m.a > .05 && m.b < -.05;
    });
  });
  await page.keyboard.up("ArrowRight");
  await page.keyboard.up("ArrowUp");
  // Keeping Shift and Space held after steering ends must not keep firing.
  await page.mouse.move(400, 400);
  await page.waitForTimeout(100);
  assert.equal(await trailColor(trail), "blue");
  await trail.waitFor({ state:"hidden" });
  await shots.first().waitFor({state:"detached"});
  assert.equal(await shots.count(), 0);
  await page.keyboard.up("Space");
  await page.keyboard.up("ShiftLeft");
  await page.keyboard.down("ArrowLeft");
  await page.keyboard.down("ShiftRight");
  await page.waitForTimeout(160);
  assert.equal(await trailColor(trail), "blue");
  await page.keyboard.up("ShiftRight");
  await page.keyboard.press("Space");
  assert.equal(await shots.count(), 1);
  await page.keyboard.down("ShiftLeft");
  await trail.waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".ship,.pulse,.boost").count(), 0);
  await page.keyboard.up("ArrowLeft");
  await page.keyboard.up("ShiftLeft");
});

test("Chrome New Tab offers a separate flight with the unmodified extension", async t => {
  const context = await chromium.launchPersistentContext("", {
    ...browserOptions, headless: true, ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--disable-extensions-except="+source, "--load-extension="+source]
  });
  t.after(() => context.close());
  const page = context.pages()[0];
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 6000 });
  await page.goto("chrome://newtab/", { waitUntil: "domcontentloaded" });
  const newTabUrl = page.url();
  console.log("Chrome New Tab URL", newTabUrl);
  await worker.evaluate(() => chrome.storage.local.set({ship:"fighter",totals:{distance:5000}}));
  await worker.evaluate(() => chrome.action.openPopup());
  const client = await context.newCDPSession(page);
  await page.waitForTimeout(600);
  const { targetInfos } = await client.send("Target.getTargets");
  const { targetId } = targetInfos.find(info => info.url.endsWith("/hangar.html"));
  const { sessionId } = await client.send("Target.attachToTarget", {targetId});
  const flight = context.waitForEvent("page", { predicate: p => p.url().includes("?flight="), timeout: 6000 });
  await client.send("Target.sendMessageToTarget", {
    sessionId, message: JSON.stringify({ id:1, method:"Runtime.evaluate", params:{
      expression:'if(document.querySelector("#launch").textContent === "Open flight preview") document.querySelector("#launch").click()'
    }})
  });
  const preview = await flight;
  await preview.locator(".ship").waitFor({timeout:5000});
  assert.equal(await preview.evaluate(() => cursorProbe.active()), "fighter");
  assert.equal(await preview.locator("#launch").textContent(), "Dock Fighter");
  assert.notEqual(page, preview);
  assert.equal(page.url(), newTabUrl);
  assert.equal(page.isClosed(), false);
});

test("Explore aims with the mouse while arrow flight and dragging move the ship independently", async t => {
  const browser = await chromium.launch({ ...browserOptions, headless:true });
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1200,height:700}});
  page.setDefaultTimeout(5000);
  await page.clock.install({time:new Date("2026-01-01T00:00:00Z")});
  await page.goto(pathToFileURL(path.join(source,"hangar.html")).href);
  await page.waitForSelector("#launch:enabled");
  await page.check("#explore");
  await page.click("#arrowsOnly");
  assert(await page.isDisabled("#explore"));
  assert.equal(await page.isChecked("#explore"),false);
  await page.clock.pauseAt(new Date("2026-01-01T00:00:05Z"));
  await page.evaluate(() => document.querySelector("#launch").onclick());
  const center = async (selector=".ship") => {
    const box = await page.locator(selector).boundingBox();
    return [box.x+box.width/2,box.y+box.height/2];
  };
  assert.deepEqual(await center(),[600,350]);
  await page.mouse.move(1195,690);
  await page.clock.runFor(160);
  assert.deepEqual(await center(".aim"),[1195,690]);
  assert.deepEqual(await center(),[600,350]);
  await page.mouse.click(600,350);
  await page.clock.runFor(180);
  assert.equal(await page.locator(".bubble").isVisible(),false);
  await page.clock.fastForward(30000);
  await page.clock.runFor(400);
  assert.deepEqual(await center(),[600,350]);
  assert.deepEqual(await center(".aim"),[600,350]);
  await page.keyboard.press("ArrowUp");
  await page.clock.runFor(50);
  assert.deepEqual(await center(),[600,346]);
  assert.deepEqual(await center(".aim"),[600,350]);
  await page.keyboard.down("ArrowRight");
  await page.clock.runFor(500);
  const normal = await center();
  assert(Math.abs(normal[0]-705) < 5);
  await page.keyboard.down("ShiftLeft");
  await page.keyboard.down("Space");
  await page.mouse.move(380,90);
  await page.clock.runFor(500);
  assert.equal(await trailColor(page.locator(".boost")), "gold");
  assert(await page.locator(".pulse").count() > 0);
  const end = await center();
  assert(Math.abs(end[0]-normal[0]-210)<8 && end[1] === 346);
  assert.deepEqual(await center(".aim"),[380,90]);
  assert(await page.locator(".label").isVisible());
  await page.keyboard.up("ArrowRight");
  await page.keyboard.up("Space");
  await page.keyboard.up("ShiftLeft");
  await page.mouse.move(10,680);
  await page.clock.runFor(1500);
  assert.deepEqual(await center(),end);
  assert.deepEqual(await center(".aim"),[10,680]);
  assert(await page.locator(".label").isVisible());
  await page.clock.fastForward(20000);
  await page.clock.runFor(500);
  assert.deepEqual(await center(),end);
  const flown = await page.evaluate(() => flightBook.totals.distance);
  await page.mouse.move(Math.round(end[0]),346);
  await page.mouse.down();
  await page.mouse.move(720,420,{steps:5});
  await page.clock.runFor(80);
  assert(Math.abs((await center())[0]-720)<1);
  assert.equal((await center())[1],420);
  await page.mouse.up();
  await page.mouse.move(1000,160);
  await page.clock.runFor(400);
  assert.deepEqual(await center(".aim"),[1000,160]);
  assert(Math.abs((await center())[0]-720)<1);
  assert.equal(await page.evaluate(() => flightBook.totals.distance),flown);
  await page.screenshot({path:path.join(results,"explore.png")});
  // Dragging the page from elsewhere cannot pick up Probe in passing.
  const dropped = await center();
  await page.mouse.down();
  await page.mouse.move(720,420);
  await page.mouse.move(655,280);
  await page.mouse.up();
  await page.clock.runFor(200);
  assert.deepEqual(await center(),dropped);
  // A real link under both the start and end of a drag must not activate.
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "#unexpected";
    link.style.cssText = "position:fixed;left:500px;top:300px;width:500px;height:200px";
    document.body.append(link);
  });
  await page.mouse.move(720,420);
  await page.mouse.down();
  await page.mouse.move(820,440,{steps:5});
  await page.mouse.up();
  await page.clock.runFor(200);
  assert.equal(await page.evaluate(() => location.hash),"");
  assert(Math.abs((await center())[0]-820)<1);
  // Dropping at an edge never scrolls. Steering there scrolls the page,
  // while the mouse reticle continues to point elsewhere.
  await page.evaluate(() => { document.body.style.minHeight="300vh"; });
  await page.mouse.move(820,440);
  await page.mouse.down();
  await page.mouse.move(820,699,{steps:6});
  await page.mouse.up();
  await page.mouse.move(500,240);
  await page.clock.runFor(300);
  assert.equal(await page.evaluate(() => scrollY),0);
  await page.keyboard.down("ArrowDown");
  await page.clock.runFor(350);
  await page.keyboard.up("ArrowDown");
  assert((await page.evaluate(() => scrollY)) > 20);
  assert.deepEqual(await center(".aim"),[500,240]);
  await page.evaluate(() => { document.body.style.minHeight=""; window.scrollTo(0,0); });
  await page.evaluate(() => document.querySelector("#follow").click());
  assert(await page.isChecked("#explore"));
  await page.mouse.move(640,260);
  await page.clock.runFor(2600);
  assert.deepEqual(await center(),[640,260]);
  await page.clock.runFor(10700);
  assert.equal(await page.locator(".aim").isVisible(),false);
  const midTrip = await center();
  await page.evaluate(() => document.querySelector("#arrowsOnly").click());
  await page.clock.runFor(1500);
  assert.deepEqual(await center(),midTrip);
  assert.deepEqual(await center(".aim"),[640,260]);
  assert(await page.locator(".label").isVisible());
});

test("idle flight chats, moves again, sings and yields to input", async t => {
  const browser = await chromium.launch({ ...browserOptions, headless:true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport:{width:1150,height:650} });
  await page.clock.install({ time:new Date("2026-01-01T00:00:00Z") });
  await page.goto(pathToFileURL(path.join(source, "hangar.html")).href);
  await page.waitForSelector("#launch:enabled");
  await page.clock.pauseAt(new Date("2026-01-01T00:00:05Z"));
  await page.evaluate(async () => {
    Math.random = () => .08;
    document.querySelector("#explore").checked = true;
    document.querySelector("#explore").dispatchEvent(new Event("change"));
    await document.querySelector("#launch").onclick();
  });
  const pos = () => page.locator(".ship").evaluate(c => new DOMMatrix(c.style.transform).e);
  await page.clock.runFor(10800);
  assert.equal(await pos(),575);
  await page.clock.runFor(600);
  const easingIn = await pos()-575;
  assert(easingIn > 0 && easingIn < 4);
  await page.clock.runFor(1000);
  assert((await pos()) > 625);
  assert.equal(await page.locator(".aim").isVisible(),false);
  assert.equal(await trailColor(page.locator(".boost")), "blue");
  const cruising = await pos();
  await page.clock.runFor(150);
  assert(await pos()-cruising > 8);
  await page.clock.runFor(1700);
  const braking = await pos();
  await page.clock.runFor(200);
  const easingOut = await pos()-braking;
  assert(easingOut > 0 && easingOut < 5);
  assert.equal(await page.locator(".bubble").isVisible(),false);
  await page.clock.runFor(12500);
  assert(await page.locator(".bubble").isVisible());
  assert.doesNotMatch(await page.locator(".bubble").textContent(), /doo/);
  const first = await pos();
  await page.clock.runFor(5500);
  assert(Math.abs(await pos()-first) > 60);
  assert.equal(await page.locator(".bubble").isVisible(),false);
  await page.clock.runFor(10200);
  assert.match(await page.locator(".bubble").textContent(), /doo doo doo/);
  await page.screenshot({ path:path.join(results,"song.png") });
  await page.mouse.move(680,300);
  await page.clock.runFor(180);
  assert.equal(await page.locator(".bubble").isVisible(), false);
  assert.equal(await page.locator(".label").isVisible(), true);
  await page.evaluate(() => cursorProbe.configure({speed:2,explore:false}));
  const start = await pos();
  await page.mouse.move(50,300);
  await page.clock.runFor(500);
  assert(Math.abs(start-await pos()-210)<14);
  await page.clock.runFor(14000);
  assert.equal(await pos(),50);
  assert.equal(await page.evaluate(() => scrollY),0);
});

test("formation, pet reactions, naps and manual override", async t => {
  const browser = await chromium.launch({ ...browserOptions, headless:true });
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1150,height:650}});
  page.setDefaultTimeout(5000);
  await page.clock.install({ time:new Date("2026-01-01T00:00:00Z") });
  await page.goto(pathToFileURL(path.join(source,"hangar.html")).href);
  await page.waitForSelector("#launch:enabled");
  await page.check("#wingmen");
  await page.check("#explore");
  await page.clock.pauseAt(new Date("2026-01-01T00:00:05Z"));
  await page.evaluate(async () => {
    Math.random = () => .08;
    window.clicks = 0;
    document.body.addEventListener("click",() => window.clicks++);
    await document.querySelector("#launch").onclick();
  });
  const escorts = page.locator(".wing:visible");
  const wakes = page.locator(".wing-trail:visible");
  const checkWakes = async color => {
    assert.equal(await wakes.count(),2);
    for (let i=0; i<2; i++) {
      const wake = wakes.nth(i);
      assert.equal(await trailColor(wake),color);
      const w = await wake.boundingBox(), ship = await escorts.nth(i).boundingBox();
      assert(w.width < (await page.locator(".boost").boundingBox()).width*.6);
      assert(Math.abs(w.x+w.width/2-ship.x-ship.width/2) < 1);
      assert(Math.abs(w.y+w.height/2-ship.y-ship.height/2) < 1);
    }
  };
  await page.clock.runFor(2000);
  assert.equal(await escorts.count(),2);
  assert.equal(await wakes.count(),0);
  await page.mouse.click(575,325);
  await page.clock.runFor(200);
  assert.equal(await page.evaluate(() => clicks),1);
  assert.equal(await page.locator(".bubble").getAttribute("data-mood"),"happy");
  await page.clock.runFor(1800);
  assert.equal(await page.locator(".bubble").isVisible(),false);
  await page.mouse.move(1080,325);
  await page.clock.runFor(1400);
  const [a,b] = await Promise.all([escorts.first().boundingBox(),escorts.last().boundingBox()]);
  assert(a.x < 825 && b.x < 825 && Math.abs(a.y-b.y) > 65);
  await checkWakes("blue");
  await page.screenshot({path:path.join(results,"formation.png")});
  await page.mouse.move(1148,648);
  await page.clock.runFor(700);
  await checkWakes("blue");
  await page.clock.runFor(2300);
  assert.equal(await wakes.count(),0);
  for (const wing of await escorts.all()) {
    const rect = await wing.boundingBox();
    assert(rect.x >= 0 && rect.x+rect.width <= 1150 && rect.y >= 0 && rect.y+rect.height <= 650);
  }
  await page.evaluate(() => cursorProbe.configure({speed:3}));
  await page.clock.runFor(52500);
  assert.equal(await page.locator(".ship.asleep").count(),0);
  await page.clock.runFor(30000);
  assert.equal(await page.locator(".ship.asleep").count(),1);
  assert.match(await page.locator(".bubble").textContent(),/Zzz/);
  assert.equal(await page.evaluate(() => flightBook.totals.songs),2);
  assert.equal(await page.evaluate(() => flightBook.totals.naps),1);
  await page.screenshot({path:path.join(results,"nap.png")});
  await page.keyboard.down("ArrowLeft");
  await page.keyboard.down("ShiftLeft");
  await page.clock.runFor(200);
  await checkWakes("gold");
  await page.screenshot({path:path.join(results,"wing-boost.png")});
  await page.evaluate(() => cursorProbe.configure({wingmen:false}));
  assert.equal(await page.locator(".wing-trail").count(),0);
  await page.keyboard.up("ShiftLeft");
  await page.keyboard.up("ArrowLeft");
  assert.equal(await page.locator(".asleep").count(),0);
  assert.equal(await page.locator(".bubble").isVisible(),false);
  assert.equal(await page.locator(".aim").isVisible(),true);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".wing,.wing-trail,.medal,.ship").count(),0);
});

test("the sight replaces the pointer and yields to hands and I-beams in both modes", async t => {
  const browser = await chromium.launch({ ...browserOptions, headless:true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3500);
  await page.setContent(`<style>body{margin:0}body>*{display:block;width:260px;height:50px}</style>
    <main style="cursor:crosshair!important">Surface</main>
    <a href="#ok" style="cursor:pointer"><span>Hand</span></a>
    <section style="cursor:text">I-beam</section>
    <input><div>Plain text</div><aside style="cursor:move"></aside>`);
  for (const name of ["models/probe","fleet","renderer","reticles","flight"]) {
    await page.addScriptTag({path:path.join(source,name+".js")});
  }
  const aim = page.locator(".aim");
  const check = async (x,y,cursor,visible) => {
    await page.mouse.move(x,y);
    await page.waitForFunction(([x,y,cursor]) =>
      getComputedStyle(document.elementFromPoint(x,y)).cursor === cursor,[x,y,cursor]);
    await aim.waitFor({state:visible ? "visible" : "hidden"});
    assert.equal(await aim.count(),1);
  };
  for (const mode of [false,true]) {
    await page.evaluate(arrowsOnly => cursorProbe.start(cursorProbeAsset,{arrowsOnly,explore:false}),mode);
    await check(30,25,"none",true);
    await check(10,60,"pointer",false);
    await page.mouse.click(10,60);
    assert.equal(await page.evaluate(() => location.hash),"#ok");
    await check(10,125,"text",false);
    await check(10,175,"text",false);
    await check(10,210,"auto",false);
    await check(230,210,"none",true);
    await check(10,210,"auto",false);
    await check(30,275,"none",true);
    await check(30,25,"none",true);
    await page.keyboard.press("Escape");
    assert.equal(await aim.count(),0);
    assert.deepEqual(await page.evaluate(() => [
      document.querySelector("main").style.cursor,document.querySelector("main").style.getPropertyPriority("cursor"),
      document.querySelector("aside").style.cursor, document.body.querySelector("div").hasAttribute("style")
    ]),["crosshair","important","move",false]);
  }
});

test("standalone preview, frame timing and idle stop", async t => {
  const browser = await chromium.launch({ ...browserOptions, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1100, height: 620 } });
  page.setDefaultTimeout(5000);
  await page.goto(pathToFileURL(path.join(source, "hangar.html")).href);
  await page.click("#launch");
  await page.locator(".ship").waitFor();
  await page.waitForTimeout(1600);
  await page.screenshot({ path: path.join(results, "preview.png") });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(50);
  assert.equal(await page.textContent("#launch"), "Launch Probe");
  await page.click("#next");
  await page.waitForSelector("#launch.locked:disabled");
  assert.equal(await page.textContent("h1"), "Fighter");
  await page.click("#prev");
  await page.waitForSelector("#launch:enabled");
  // Integrate identical flights at different display refresh rates.
  for (const hz of [30, 60, 90, 144]) {
    const report = await page.evaluate(async hz => {
      let now = 0, queue = [], draws = 0, pose, ports;
      const original = createShip;
      globalThis.createShip = async (...args) => {
        ports = args[2];
        const render = await original(...args);
        return (...angles) => { draws++; pose = angles; render(...angles); };
      };
      const frame = window.requestAnimationFrame;
      window.requestAnimationFrame = f => queue.push(f);
      performance.now = () => now;
      await cursorProbe.start(cursorProbeAsset);
      const c = [...document.querySelectorAll("div")].find(el => el.shadowRoot).shadowRoot.querySelector(".ship");
      const pos = () => { const m = new DOMMatrix(c.style.transform); return [m.e,m.f]; };
      const span = () => {
        const trail = c.getRootNode().querySelector(".boost");
        // Probe's two nozzles sit below center. Measure from the aftmost
        // opening across the whole wake, not along the empty centerline.
        const half = trail.width/2;
        const strip = trail.getContext("2d").getImageData(0,half-32,half,64).data;
        let first = half;
        for (let i=3; i<strip.length; i+=4) if (strip[i]) first = Math.min(first,(i>>2)%half);
        return (half-first)*parseFloat(trail.style.width)/trail.width + Math.min(...ports.map(p => p.x))*80*.91;
      };
      let [x,y] = pos(), distance = 0;
      for(let i = 1; i <= 3*hz; i++) {
        now = i*1000/hz;
        queue.splice(0).forEach(cb => cb(now));
        const [a,b] = pos();
        if (i <= hz/2) distance += Math.hypot(a-x,b-y);
        x = a; y = b;
      }
      const idle = { x, y, draws, pending: queue.length };
      const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, {
        key: code === "ShiftLeft" ? "Shift" : code, code, cancelable:true
      }));
      const advance = seconds => {
        const start = now;
        for (let i = 1; i <= seconds*hz; i++) {
          now = start + i*1000/hz;
          queue.splice(0).forEach(cb => cb(now));
        }
      };
      key("keydown", "ArrowRight");
      advance(.5);
      const normal = pos()[0];
      key("keydown", "ShiftLeft");
      advance(.5);
      const boosted = pos()[0];
      const gold = span();
      key("keyup", "ShiftLeft");
      advance(.5);
      const resumed = pos()[0];
      const blue = span();
      key("keyup", "ArrowRight");
      // Steer up while still facing right. The new bolt must follow the
      // last visible pose, even when the next arrow points elsewhere.
      key("keydown", "ArrowUp");
      advance(.2);
      const [yaw, tilt] = pose;
      const expected = Math.atan2(Math.cos(yaw)*Math.sin(tilt), Math.sin(yaw));
      key("keydown", "Space");
      key("keyup", "Space");
      advance(1/hz);
      const bolt = c.getRootNode().querySelector(".pulse");
      const transform = new DOMMatrix(bolt.style.transform);
      const angle = Math.atan2(transform.b,transform.a);
      key("keyup", "ArrowUp");
      advance(2);
      const stopped = queue.length;
      cursorProbe.stop();
      await cursorProbe.start(cursorProbeAsset,{arrowsOnly:true,explore:false});
      const pilot = [...document.querySelectorAll("div")].find(el => el.shadowRoot).shadowRoot.querySelector(".ship");
      const point = () => new DOMMatrix(pilot.style.transform);
      key("keydown","ArrowRight");
      advance(1/hz);
      const first = point().e;
      advance((hz/2-1)/hz);
      const straight = point().e;
      key("keyup","ArrowRight");
      key("keydown","ArrowDown");
      advance(.5);
      const corner = point(), flyingTilt = pose[1];
      key("keyup","ArrowDown");
      advance(1/hz);
      const settlingTilt = pose[1];
      advance(1);
      const parked = point();
      const explore = {first,straight,corner:[corner.e,corner.f],parked:[parked.e,parked.f],
        flyingTilt,settlingTilt,rest:pose[1],pending:queue.length};
      cursorProbe.stop();
      delete performance.now;
      window.requestAnimationFrame = frame;
      globalThis.createShip = original;
      return { hz, distance, ...idle, boostTravel: boosted-normal, resumedTravel: resumed-boosted, stopped, angle, expected, gold, blue, explore };
    }, hz);
    console.log(report);
    assert(Math.abs(report.distance-105) < .02);
    assert.deepEqual([report.x, report.y, report.pending], [550,310,0]);
    assert(report.draws < 80);
    assert(Math.abs(report.boostTravel-210) < .02);
    assert(Math.abs(report.resumedTravel-105) < .02);
    assert(Math.abs(report.blue-116) < 6 && Math.abs(report.gold-232) < 7);
    assert.equal(report.stopped, 0);
    assert(Math.abs(report.angle-report.expected) < .0001);
    assert(report.angle > -1.45 && report.angle < -.01);
    const e = report.explore, radius = 210/(5*Math.PI);
    assert(Math.abs(e.first-550-210/hz) < .02);
    assert(Math.abs(e.straight-655) < .02);
    assert(Math.abs(e.corner[0]-655-radius) < .02 && Math.abs(e.corner[1]-394-radius) < .02);
    assert.deepEqual(e.parked,e.corner);
    assert(e.settlingTilt > 0 && e.settlingTilt <= e.flyingTilt);
    assert.equal(e.rest,0);
    assert.equal(e.pending,0);
  }
});
