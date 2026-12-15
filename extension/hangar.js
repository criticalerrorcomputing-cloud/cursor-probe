const preview = location.protocol !== "chrome-extension:";
const get = selector => document.querySelector(selector);
const ships = Object.keys(fleet);
const launch = get("#launch");
let selected, active, tabId, revision = 0;
const request = command => chrome.runtime.sendMessage({ command, tabId, ship: selected });

function update() {
  launch.textContent = active === selected ? "Dock " + fleet[selected] :
    (active ? "Switch to " : "Launch ") + fleet[selected];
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
  let ship = "probe";
  if (preview) {
    document.body.classList.add("preview");
    get("#toggle").hidden = true;
    window.addEventListener("keydown", e => {
      if (e.key === "Escape") setTimeout(() => { active = cursorProbe.active(); update(); }, 0);
    }, true);
  } else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab.id;
    const prefs = await chrome.storage.local.get({ ship });
    if (Object.hasOwn(fleet, prefs.ship)) ship = prefs.ship;
    const result = await request("status");
    active = result.active;
    if (result.unavailable) notice("Open a regular website to launch. Chrome protects this page.");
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
      } else {
        const result = await request("launch");
        if (result.unavailable) notice("Open a regular website to launch. Chrome protects this page.");
        else window.close();
      }
    } finally {
      launch.disabled = false;
    }
  };
}
init().catch(() => notice("Unable to load the hangar. Reopen Cursor Probe to try again."));
