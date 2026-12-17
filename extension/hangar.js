const params = new URLSearchParams(location.search);
const flightId = params.get("flight");
const autoLaunch = Object.hasOwn(fleet, flightId) || Object.hasOwn(skinStore, flightId);
const installed = location.protocol === "chrome-extension:";
const preview = !installed || autoLaunch || params.has("skins");
const get = selector => document.querySelector(selector);
const ships = Object.keys(fleet);
const launch = get("#launch");
const owned = new Map();
let selected, active, tabId, revision = 0, previewOnly = false, model;
const settings = { speed:1, explore:!matchMedia("(prefers-reduced-motion: reduce)").matches, wingmen:false, arrowsOnly:false };
const request = command => chrome.runtime.sendMessage({ command, tabId, ship: selected });
const available = id => owned.has(id) || canFly(id, flightBook.totals);
let ready = false;

function update() {
  if (!selected) return;
  const rank = pilotRank(flightBook.totals), next = pilotRanks[rank.level];
  const distance = Math.floor(flightBook.totals.distance || 0);
  get("#log").textContent = "Lv " + rank.level + " · Flight log";
  const bar = get("#progress");
  bar.max = next ? next.distance-rank.distance : 1;
  bar.value = next ? distance-rank.distance : 1;
  get(".meter").textContent = next ?
    (next.distance-distance).toLocaleString() + " px to " + fleet[next.id] + " · Lv " + next.level :
    "Max level · All 11 ships unlocked";
  const locked = !available(selected);
  launch.disabled = !ready || locked;
  launch.classList.toggle("locked", locked);
  if (locked) {
    const target = pilotRanks.find(r => r.id === selected);
    launch.textContent = "Level " + target.level + " · Fly " + (target.distance-distance).toLocaleString() + " more px";
    return;
  }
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
  ready = false;
  get("h1").textContent = fleet[id];
  update();
  const hull = owned.get(id)?.id || id;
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
  model = owned.get(id) || cursorProbeAsset;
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
  if (installed && !autoLaunch && available(id)) await chrome.storage.local.set({ ship: id });
  if (token === revision) {
    ready = true;
    update();
  }
}

function addSkin(asset) {
  const id = asset.skin;
  owned.set(id, asset);
  if (!ships.includes(id)) ships.push(id);
  fleet[id] = skinStore[id].name;
}

let viewing = null, checking = null, collection = false;
const expired = skin => !!skin.ends && Date.now() >= skin.ends;
function remaining(skin) {
  const min = Math.ceil((skin.ends-Date.now())/60000);
  return min <= 0 ? "Sale ended" : (min >= 1440 ? Math.floor(min/1440)+"d " : "") +
    Math.floor(min/60)%24 + "h " + min%60 + "m left";
}
const price = skin => "$" + (skin.cents/100).toFixed(2);
const descriptions = {
  dragon:"Polished gold scales, glowing amber eyes and a trail of drifting embers.",
  alien:"A glossy teal shell drips slime as its engines pulse with green light.",
  "neo-cyberpunk":"Violet armor and electric blue engine lights on the Battleship’s swept wings.",
  police:"White armor, black rails and red and blue markings for the Dreadnaught.",
  "commoditizer-fighter":"A weathered utility fighter with broad wings and twin banks of engines.",
  "commoditizer-titan":"A long cargo hull with ribbed containers and worn ivory plating."
};

function renderCatalog() {
  const list = get("#catalog");
  list.replaceChildren();
  const count = Object.keys(skinStore).length;
  get("#summary").textContent = count + " skins · " + (owned.size ? owned.size + " installed" : "2 Legendary");
  get("#collection").setAttribute("aria-pressed", String(collection));
  if (collection && !owned.size) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Your collection is empty. Import a skin from your order email to fly it here.";
    list.append(empty);
  }
  for (const [id, skin] of Object.entries(skinStore)) {
    if (collection && !owned.has(id)) continue;
    if (id === "dragon" && !collection) {
      const divider = document.createElement("div");
      divider.className = "store-divider";
      divider.textContent = ships.some(key => owned.has(key) && key !== "christmas") ? "Fleet skins" : "Coming soon";
      list.append(divider);
    }
    const card = document.createElement("button");
    card.className = "skin-card";
    card.dataset.skin = id;
    card.dataset.tier = skin.tier;
    card.innerHTML = '<span class="rarity"></span><b></b><span class="skin-image"><span class="portrait"></span></span><strong></strong>';
    card.querySelector(".rarity").textContent = skin.tier + (skin.ends && !owned.has(id) ? " · "+remaining(skin) : "");
    card.querySelector("b").textContent = owned.has(id) ? "Owned" : expired(skin) ? "Ended" : price(skin);
    card.querySelector(".portrait").dataset.skin = id;
    card.querySelector("strong").textContent = skin.name;
    card.onclick = () => showSkin(id);
    list.append(card);
  }
}

function cancelCheck() {
  checking?.abort();
  checking = null;
  get("#cart-status").hidden = true;
  get("#buy").disabled = false;
}

function showGallery(open) {
  cancelCheck();
  const previous = viewing;
  viewing = null;
  get("#hangar").hidden = open;
  get("#gallery").hidden = !open;
  get("#collection").hidden = false;
  if (!open) collection = false;
  get("#catalog").hidden = false;
  get("#skin-detail").hidden = true;
  get("#back").textContent = "‹ Hangar";
  get("#restore").textContent = "Import skin";
  if (open) renderCatalog();
  const priorCard = previous && get('.skin-card[data-skin="'+previous+'"]');
  (open ? priorCard || get("#back") : get("#skins")).focus();
}

function showSkin(id) {
  cancelCheck();
  viewing = id;
  const skin = skinStore[id], installedSkin = owned.has(id);
  get("#catalog").hidden = true;
  get("#skin-detail").hidden = false;
  get("#skin-detail").dataset.tier = skin.tier;
  get("#collection").hidden = true;
  get("#back").textContent = collection ? "‹ Owned" : "‹ All skins";
  get("#back").focus();
  get("#portrait").dataset.skin = id;
  for (const view of document.querySelectorAll(".views button")) view.dataset.skin = id;
  get(".views .front").ariaLabel = id === "christmas" ? "Front view" : "Top view";
  get(matchMedia("(prefers-reduced-motion: reduce)").matches ? ".views .portrait" : ".views .spin").click();
  get("#tier").textContent = skin.tier;
  get("#skin-detail h2").textContent = skin.name;
  get("#terms").textContent = installedSkin ? "Installed" :
    (skin.variant ? "One-time purchase" : "Coming soon") + " · " + price(skin) + " USD";
  get("#deadline").hidden = !skin.ends || installedSkin;
  updateCountdown();
  get("#buy").hidden = !installedSkin && (!skin.variant || expired(skin));
  get("#buy").textContent = installedSkin ? "Use " + skin.name : "Buy · " + price(skin);
  get("#delivery").textContent = installedSkin ? "Select this skin to fly it from the hangar." :
    expired(skin) ? "Already bought it? Import your saved skin file." :
    skin.variant ? "Opens your CEC cart. After checkout, import the skin file from your order email." :
    descriptions[id];
  get("#restore").textContent = installedSkin ? "Reimport skin" : "Import skin";
}

function updateCountdown() {
  const skin = skinStore[viewing];
  if (!skin?.ends || owned.has(viewing)) return;
  get("#deadline").textContent = remaining(skin) + " · Dec 31, 11:59 PM CT";
  if (expired(skin)) {
    cancelCheck();
    get("#terms").textContent = "No longer available";
    get("#buy").hidden = true;
    get("#delivery").textContent = "Already bought it? Import your saved skin file.";
  }
}

async function buySkin() {
  const id = viewing, skin = skinStore[id];
  if (owned.has(id)) {
    showGallery(false);
    await select(id);
    launch.focus();
    return;
  }
  if (!skin?.variant || checking) return;
  if (expired(skin)) return updateCountdown();
  const store = "https://www.criticalerrorcomputing.com";
  const status = get("#cart-status");
  const controller = checking = new AbortController();
  status.hidden = false;
  status.textContent = "Checking availability…";
  get("#buy").disabled = true;
  try {
    const response = await fetch(store + "/products/" + skin.handle + ".js", {
      credentials:"omit", referrerPolicy:"no-referrer", cache:"no-store",
      signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])
    });
    if (controller.signal.aborted) return;
    if (response.status === 404) {
      status.textContent = "Coming soon. This skin isn’t on sale yet.";
      return;
    }
    if (!response.ok) throw new Error("Store unavailable");
    const item = (await response.json()).variants.find(v => v.id === skin.variant);
    if (controller.signal.aborted) return;
    if (expired(skin)) return updateCountdown();
    if (!item?.available || item.price !== skin.cents) {
      status.textContent = "This skin is currently unavailable at " + price(skin) + ".";
      return;
    }
    const url = store + "/cart/" + skin.variant + ":1?storefront=true";
    if (installed) await chrome.tabs.create({ url });
    else location.assign(url);
    status.hidden = true;
  } catch {
    if (!controller.signal.aborted) status.textContent = "Couldn’t reach the CEC store. Try again.";
  } finally {
    if (checking === controller) {
      checking = null;
      get("#buy").disabled = false;
    }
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
  flightBook.totals = totals;
  if (selected) update();
}

function setupControls() {
  const journal = get("#journal");
  get("#log").onclick = () => {
    cancelCheck();
    viewing = null;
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
  renderCatalog();
  get("#skins").onclick = () => showGallery(true);
  get("#collection").onclick = () => {
    collection = !collection;
    renderCatalog();
  };
  function tickSale() {
    if (get("#gallery").hidden) return;
    if (viewing) return updateCountdown();
    const card = get('.skin-card[data-skin="christmas"]');
    if (card && !owned.has("christmas")) {
      card.querySelector(".rarity").textContent = "Limited · " + remaining(skinStore.christmas);
      if (expired(skinStore.christmas)) card.querySelector("b").textContent = "Ended";
    }
  }
  // Keep the sale deadline aligned to wall time, including after a suspended tab wakes.
  function scheduleSale() {
    tickSale();
    if (!expired(skinStore.christmas)) setTimeout(scheduleSale, 60000-Date.now()%60000);
  }
  scheduleSale();
  document.addEventListener("visibilitychange", tickSale);
  get("#back").onclick = () => showGallery(!!viewing);
  get("#buy").onclick = buySkin;
  const views = document.querySelectorAll(".views button");
  for (const view of views) view.onclick = () => {
    get("#portrait").className = view.className;
    get("#portrait").ariaLabel = skinStore[viewing].name+" · "+view.ariaLabel;
    views.forEach(b => b.setAttribute("aria-pressed", String(b === view)));
  };
  get("#restore").onclick = () => {
    cancelCheck();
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
      const text = Object.values(skinStore).some(s => s.size === file.size) && await file.text();
      const asset = await readSkin(text);
      if (!asset) {
        feedback.textContent = "Unrecognized skin. Choose the original file from your order.";
        return;
      }
      if (installed) await chrome.storage.local.set({ [asset.skin]:text, ship:asset.skin });
      addSkin(asset);
      renderCatalog();
      await select(asset.skin);
      feedback.textContent = installed ? "Saved! Launch here to preview, or open Cursor Probe on a website." :
        "Preview only. Import in the extension to keep this skin.";
    } catch {
      feedback.textContent = "Import failed. Reopen Skins and try again.";
    }
  };
}

// A browser reload invalidates the scripts already running in other tabs.
// Ask our own flights to settle their last counters before reloading.
async function reloadExtension() {
  get("#reload").disabled = true;
  try {
    const tabs = await chrome.tabs.query({discarded:false});
    const receipts = tabs.filter(tab => !tab.frozen && tab.id >= 0).map(({id}) =>
      chrome.tabs.sendMessage(id, {command:"dock-for-reload"}).catch(() => {}));
    for (const view of chrome.extension.getViews({type:"tab"})) {
      receipts.push(view.cursorProbe?.stop());
    }
    await Promise.race([Promise.allSettled(receipts), new Promise(resolve => setTimeout(resolve, 2000))]);
    chrome.runtime.reload();
  } catch {
    get("#reload").disabled = false;
    notice("Reload failed. Try reloading Cursor Probe in chrome://extensions.");
  }
}

async function init() {
  let ship = "probe";
  if (installed) {
    const files = await chrome.storage.local.get(Object.keys(skinStore));
    for (const id of Object.keys(skinStore)) {
      const asset = await readSkin(files[id],id);
      if (asset) addSkin(asset);
    }
    // Read progress after the asynchronous skin checks, immediately before
    // subscribing, so a level earned during startup isn't missed.
    const prefs = await chrome.storage.local.get({ ship, ...settings, totals:{} });
    if (owned.has(prefs.ship) || canFly(prefs.ship, prefs.totals)) ship = prefs.ship;
    settings.speed = prefs.speed;
    settings.explore = prefs.explore;
    settings.wingmen = prefs.wingmen;
    settings.arrowsOnly = prefs.arrowsOnly;
    flightBook.totals = prefs.totals;
  }
  setupControls();
  if (autoLaunch) ship = available(flightId) ? flightId : "probe";
  if (preview) {
    document.body.classList.add("preview");
    get("#toggle").hidden = true;
    window.addEventListener("keydown", e => {
      if (e.key === "Escape") setTimeout(() => { active = cursorProbe.active(); update(); }, 0);
    }, true);
  } else {
    get("footer").hidden = false;
    get("footer small").textContent = "v" + chrome.runtime.getManifest().version;
    get("#reload").onclick = reloadExtension;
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
    if (!ready || !available(selected)) return;
    ready = false;
    launch.disabled = true;
    try {
      if (preview) {
        await cursorProbe.stop();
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
      ready = true;
      update();
    }
  };
  if (autoLaunch) await launch.onclick();
}
init().catch(() => notice("Unable to load the hangar. Reopen Cursor Probe to try again."));
