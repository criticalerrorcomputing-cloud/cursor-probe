const flightId = new URLSearchParams(location.search).get("flight");
const autoLaunch = Object.hasOwn(fleet, flightId);
const preview = location.protocol !== "chrome-extension:" || autoLaunch;
const get = selector => document.querySelector(selector);
const ships = Object.keys(fleet);
const launch = get("#launch");
let selected, active, tabId, revision = 0, previewOnly = false;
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
  const script = document.createElement("script");
  script.src = "models/" + id + ".js";
  script.async = false;
  await new Promise((resolve, reject) => {
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  });
  script.remove();
  if (token !== revision) return;
  const draw = await createShip(get("canvas"), cursorProbeAsset);
  if (token !== revision) return;
  draw(id === "probe" ? .64 : 1.06, id === "probe" ? .16 : .54, -.08);
  if (!preview) await chrome.storage.local.set({ ship: id });
  if (token === revision) launch.disabled = false;
}

async function init() {
  let ship = autoLaunch ? flightId : "probe";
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
    const prefs = await chrome.storage.local.get({ ship });
    if (Object.hasOwn(fleet, prefs.ship)) ship = prefs.ship;
    const result = await request("status");
    active = result.active;
    if (result.unavailable) offerPreview();
    if (!(await chrome.commands.getAll()).some(c => c.name === "toggle-flight" && c.shortcut === "Alt+P")) {
      get("#toggle").hidden = true;
    }
  }
  await select(active || ship);
  for (const [key, step] of [["#prev", -1], ["#next", 1]]) {
    get(key).onclick = () => select(ships[(ships.indexOf(selected)+ships.length+step)%ships.length]);
  }
  launch.onclick = async () => {
    launch.disabled = true;
    try {
      if (preview) {
        cursorProbe.stop();
        active = active === selected ? null : await cursorProbe.start(cursorProbeAsset);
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
