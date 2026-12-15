const params = new URLSearchParams(location.search);
const flightId = params.get("flight");
const autoLaunch = Object.hasOwn(fleet, flightId) || flightId === "christmas";
const installed = location.protocol === "chrome-extension:";
const preview = !installed || autoLaunch || params.has("skins");
const get = selector => document.querySelector(selector);
const ships = Object.keys(fleet);
const launch = get("#launch");
let selected, active, tabId, revision = 0, previewOnly = false, model, christmas;
const settings = { speed:1, explore:!matchMedia("(prefers-reduced-motion: reduce)").matches };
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
  notice("Chrome blocks flight here. Try your ship in a separate tab, or launch it on a website.");
  update();
}

function notice(message) {
  get("#notice").textContent = message;
  get("#notice").hidden = !message;
}

async function select(id) {
  const token = ++revision;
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
  draw(model.id === "probe" ? .64 : 1.06, model.id === "probe" ? .16 : .54, -.08);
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

function setupControls() {
  const speed = get("#speed"), explore = get("#explore");
  speed.value = settings.speed;
  explore.checked = settings.explore;
  const showSpeed = () => get("output").value = speed.value+"×";
  showSpeed();
  speed.oninput = explore.onchange = async event => {
    showSpeed();
    const key = event.target.id;
    settings[key] = key === "speed" ? speed.valueAsNumber : explore.checked;
    if (preview) cursorProbe.configure(settings);
    if (installed) await chrome.storage.local.set({ [key]:settings[key] });
  };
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
    const prefs = await chrome.storage.local.get({ ship, ...settings, christmas:null });
    const asset = await readChristmas(prefs.christmas);
    if (asset) addChristmas(asset);
    if (Object.hasOwn(fleet, prefs.ship)) ship = prefs.ship;
    settings.speed = prefs.speed;
    settings.explore = prefs.explore;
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
