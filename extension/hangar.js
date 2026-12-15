const params = new URLSearchParams(location.search);
const flightId = params.get("flight");
const autoLaunch = Object.hasOwn(fleet, flightId) || flightId === "christmas";
const installed = location.protocol === "chrome-extension:";
const preview = !installed || autoLaunch || params.has("skins");
const get = selector => document.querySelector(selector);
const ships = Object.keys(fleet);
const launch = get("#launch");
let selected, active, tabId, revision = 0, previewOnly = false, model, christmas;
const settings = { speed:1, explore:!matchMedia("(prefers-reduced-motion: reduce)").matches, wingmen:false, arrowsOnly:false };
const request = command => chrome.runtime.sendMessage({ command, tabId, ship: selected });

function update() {
  if (previewOnly) {
    launch.textContent = "Open flight preview";
    return;
  }
  launch.textContent = active === selected ? "Dock " + fleet[selected] :
    (active ? "Switch to " : "Launch ") + fleet[selected];
}

function offerPreview() {
  previewOnly = true;
  get("#toggle").hidden = true;
  notice("Chrome blocks flight here. Try a separate tab.");
  update();
}

function notice(message) {
  get("#notice").textContent = message;
  get("#notice").hidden = !message;
}

async function select(id) {
  const token = ++revision;
  const pet = get("#pet");
  pet.hidden = true;
  pet.disabled = false;
  pet.textContent = "♡";
  selected = id;
  launch.disabled = true;
  get("h1").textContent = fleet[id];
  const num = value => String(value).padStart(2, "0");
  get(".meter").textContent = num(ships.indexOf(id)+1) + " / " + num(ships.length);
  update();
  const hull = id === "christmas" ? "probe" : id;
  const script = document.createElement("script");
  script.src = "models/" + hull + ".js";
  script.async = false;
  await new Promise((resolve, reject) => {
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  });
  script.remove();
  if (token !== revision) return;
  model = id === "christmas" ? christmas : cursorProbeAsset;
  const draw = await createShip(get("canvas"), model);
  if (token !== revision) return;
  const probe = model.id === "probe";
  draw(probe ? .64 : 1.06, probe ? .16 : .54, -.08);
  pet.hidden = !probe;
  pet.onclick = () => {
    pet.disabled = true;
    pet.textContent = "♥";
    get("h1").textContent = ["Aww, captain!", "Again! Again!", "Beep boop ♥", "That tickles!"][Math.floor(Math.random()*4)];
    flightBook.credit({pets:1}).catch(() => {});
    const start = performance.now();
    function roll(now) {
      if (token !== revision) return;
      const t = Math.min(1, Math.max(0, (now-start)/780));
      draw(.64, .16, -.08 + Math.PI*2*t*t*(3-2*t));
      if (t < 1) requestAnimationFrame(roll);
    }
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) requestAnimationFrame(roll);
    setTimeout(() => {
      if (token !== revision) return;
      pet.disabled = false;
      pet.textContent = "♡";
      get("h1").textContent = fleet[id];
    }, 1400);
  };
  if (installed && !autoLaunch) await chrome.storage.local.set({ ship: id });
  if (token === revision) launch.disabled = false;
}

function addChristmas(asset) {
  christmas = asset;
  if (!ships.includes("christmas")) ships.push("christmas");
  fleet.christmas = "Christmas Probe";
  get("#quick-buy").textContent = "Use skin";
  get("#buy").textContent = "Use Christmas Probe";
  get("#terms").textContent = "Installed";
  get("#delivery").textContent = "Select this skin to fly it from the hangar.";
  get("#restore").textContent = "Reimport skin";
}

function showGallery(open) {
  get("#hangar").hidden = open;
  get("#gallery").hidden = !open;
  get(open ? "#back" : "#skins").focus();
}

async function buySkin() {
  if (christmas) {
    await select("christmas");
    showGallery(false);
    launch.focus();
    return;
  }
  const store = "https://www.criticalerrorcomputing.com";
  const variant = 57648580493476;
  const status = get("#cart-status");
  const buttons = document.querySelectorAll(".buy");
  showGallery(true);
  status.hidden = false;
  status.textContent = "Checking availability…";
  buttons.forEach(b => b.disabled = true);
  try {
    // Only contact the store on Buy. Check the public listing, since a
    // draft variant can still be marked available in Shopify Admin.
    const response = await fetch(store + "/products/cursor-probe-christmas.js", {
      credentials:"omit", referrerPolicy:"no-referrer", cache:"no-store",
      signal:AbortSignal.timeout(8000)
    });
    if (response.status === 404) {
      status.textContent = "Coming soon. This skin isn’t on sale yet.";
      return;
    }
    if (!response.ok) throw new Error("Store unavailable");
    const product = await response.json();
    const item = product.variants.find(v => v.id === variant);
    if (!item?.available || item.price !== 100) {
      status.textContent = "This skin is currently unavailable at $1.";
      return;
    }
    // Shopify's storefront flag lands on the cart with one skin.
    const url = store + "/cart/" + variant + ":1?storefront=true";
    if (installed) await chrome.tabs.create({ url });
    else location.assign(url);
    status.hidden = true;
  } catch {
    status.textContent = "Couldn’t reach the CEC store. Try again.";
  } finally {
    buttons.forEach(b => b.disabled = false);
  }
}

function renderLog(totals) {
  const secs = Math.floor(totals.seconds || 0);
  const format = n => Math.floor(n || 0).toLocaleString();
  get("#miles").textContent = format(totals.distance);
  get("#shots").textContent = format(totals.shots);
  get("#duration").textContent = secs >= 3600 ? Math.floor(secs/3600)+"h "+Math.floor(secs/60)%60+"m" :
    secs >= 60 ? Math.floor(secs/60)+"m "+secs%60+"s" : secs+"s";
  let count = 0;
  const rows = flightBook.badges.map(([name, description, key, goal]) => {
    const value = totals[key] || 0, earned = value >= goal;
    if (earned) count++;
    const row = document.createElement("li");
    row.classList.toggle("earned", earned);
    for (const [tag, text] of [["i",earned ? "★" : "☆"], ["b",name],
      ["span",earned ? "Earned" : Math.floor(value*100/goal)+"%"], ["small",description]]) {
      const el = document.createElement(tag);
      el.textContent = text;
      row.append(el);
    }
    return row;
  });
  get("#badges").replaceChildren(...rows);
  get("#count").textContent = count+" / "+rows.length+" achievements";
  get("#log").textContent = "★ Flight log · "+count;
}

function setupControls() {
  const journal = get("#journal");
  get("#log").onclick = () => {
    const open = journal.hidden;
    journal.hidden = !open;
    get("#hangar").hidden = open;
    get("#gallery").hidden = true;
    get("#log").setAttribute("aria-expanded", String(open));
    get(open ? "#return" : "#log").focus();
  };
  get("#return").onclick = get("#log").onclick;
  renderLog(flightBook.totals);
  if (installed) chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.totals) renderLog(changes.totals.newValue || {});
  });
  else {
    flightBook.onchange = renderLog;
    get("#local").textContent = "Preview totals reset when you reload.";
  }
  const speed = get("#speed"), explore = get("#explore");
  function displaySettings() {
    speed.value = settings.speed;
    get("output").value = speed.value+"×";
    get("#follow").setAttribute("aria-pressed", String(!settings.arrowsOnly));
    get("#arrowsOnly").setAttribute("aria-pressed", String(settings.arrowsOnly));
    get("#wander").hidden = settings.arrowsOnly;
    get("#drag-hint").hidden = !settings.arrowsOnly;
    explore.disabled = settings.arrowsOnly;
    explore.checked = settings.explore && !settings.arrowsOnly;
    get("#wingmen").checked = settings.wingmen;
  }
  function changeSetting(key, value) {
    settings[key] = value;
    displaySettings();
    if (preview) cursorProbe.configure({[key]:value});
    if (installed) return chrome.storage.local.set({[key]:value});
  }
  displaySettings();
  get("#follow").onclick = () => changeSetting("arrowsOnly", false);
  get("#arrowsOnly").onclick = () => changeSetting("arrowsOnly", true);
  speed.oninput = () => changeSetting("speed", speed.valueAsNumber);
  explore.onchange = get("#wingmen").onchange = event => {
    changeSetting(event.target.id, event.target.checked);
  };
  if (installed && preview) chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const key of Object.keys(settings)) {
      if (changes[key]) settings[key] = changes[key].newValue;
    }
    displaySettings();
  });
  get(".packs").hidden = params.has("skins");
  get("#import").hidden = !params.has("skins");
  get("#skins").onclick = () => showGallery(true);
  get("#back").onclick = () => showGallery(false);
  get("#quick-buy").onclick = get("#buy").onclick = buySkin;
  const views = document.querySelectorAll(".views button");
  for (const view of views) view.onclick = () => {
    get("#portrait").className = view.className;
    views.forEach(b => b.setAttribute("aria-pressed", String(b === view)));
  };
  get("#restore").onclick = () => {
    if (installed) return chrome.tabs.create({ url:chrome.runtime.getURL("hangar.html?skins=1") });
    showGallery(false);
    get("#import").hidden = false;
    get("#file").click();
  };
  get("#choose").onclick = () => get("#file").click();
  get("#file").onchange = async event => {
    const [file] = event.target.files;
    if (!file) return;
    event.target.value = "";
    const feedback = get("#feedback");
    try {
      const text = file.size <= 512*1024 && await file.text();
      const asset = await readChristmas(text);
      if (!asset) {
        feedback.textContent = "Unrecognized skin. Choose the original file from your order.";
        return;
      }
      if (installed) await chrome.storage.local.set({ christmas:text, ship:"christmas" });
      addChristmas(asset);
      await select("christmas");
      feedback.textContent = installed ? "Saved! Launch here to preview, or open Cursor Probe on a website." :
        "Preview only. Import in the extension to keep this skin.";
    } catch {
      feedback.textContent = "Import failed. Reopen Skins and try again.";
    }
  };
}

async function init() {
  let ship = "probe";
  if (installed) {
    const prefs = await chrome.storage.local.get({ ship, ...settings, christmas:null, totals:{} });
    const asset = await readChristmas(prefs.christmas);
    if (asset) addChristmas(asset);
    if (Object.hasOwn(fleet, prefs.ship)) ship = prefs.ship;
    settings.speed = prefs.speed;
    settings.explore = prefs.explore;
    settings.wingmen = prefs.wingmen;
    settings.arrowsOnly = prefs.arrowsOnly;
    flightBook.totals = prefs.totals;
  }
  setupControls();
  if (autoLaunch && Object.hasOwn(fleet, flightId)) ship = flightId;
  if (preview) {
    document.body.classList.add("preview");
    get("#toggle").hidden = true;
    window.addEventListener("keydown", e => {
      if (e.key === "Escape") setTimeout(() => { active = cursorProbe.active(); update(); }, 0);
    }, true);
  } else {
    get("footer").hidden = false;
    get("footer small").textContent = "v" + chrome.runtime.getManifest().version;
    get("#reload").onclick = () => chrome.runtime.reload();
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab.id;
    const result = await request("status");
    active = result.active;
    if (result.unavailable) offerPreview();
    if (!(await chrome.commands.getAll()).some(c => c.name === "toggle-flight" && c.shortcut === "Alt+P")) {
      get("#toggle").hidden = true;
    }
  }
  await select(ship);
  for (const [key, step] of [["#prev", -1], ["#next", 1]]) {
    get(key).onclick = () => select(ships[(ships.indexOf(selected)+ships.length+step)%ships.length]);
  }
  launch.onclick = async () => {
    launch.disabled = true;
    try {
      if (preview) {
        cursorProbe.stop();
        active = active === selected ? null : await cursorProbe.start(model, settings);
        update();
      } else if (previewOnly) {
        await chrome.tabs.create({ url: chrome.runtime.getURL("hangar.html?flight=" + selected) });
        window.close();
      } else {
        const result = await request("launch");
        if (result.unavailable) offerPreview();
        else window.close();
      }
    } catch {
      notice("Launch failed. Reopen Cursor Probe and try again.");
    } finally {
      launch.disabled = false;
    }
  };
  if (autoLaunch) await launch.onclick();
}
init().catch(() => notice("Unable to load the hangar. Reopen Cursor Probe to try again."));
