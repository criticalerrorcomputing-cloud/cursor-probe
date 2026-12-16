importScripts("fleet.js");

async function control(tabId, command, ship) {
  const target = { tabId };
  const [{ result: active }] = await chrome.scripting.executeScript({
    target,
    func: () => globalThis.cursorProbe?.active() || null
  });
  if (command === "status") return active;

  if (active) {
    await chrome.scripting.executeScript({ target, func: () => globalThis.cursorProbe.stop() });
    if (command !== "launch" || ship === active) return null;
  }
  const skin = Object.hasOwn(skinStore,ship) ?
    await readSkin((await chrome.storage.local.get(ship))[ship],ship) : null;
  if (!skin && !canFly(ship, (await chrome.storage.local.get({totals:{}})).totals)) ship = "probe";
  await chrome.scripting.executeScript({
    target,
    files: ["models/" + (skin?.id || ship) + ".js", "fleet.js", "renderer.js", "reticles.js", "flight.js"]
  });
  const [{ result }] = await chrome.scripting.executeScript({
    target, args: [skin], func: model => globalThis.cursorProbe.start(model || globalThis.cursorProbeAsset)
  });
  return result;
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "toggle-flight" || !tab?.id) return;
  const { ship } = await chrome.storage.local.get({ ship: "probe" });
  try {
    await control(tab.id, "toggle", ship);
  } catch {
    // Chrome's own pages cannot host a content script.
    await chrome.action.openPopup().catch(() => {});
  }
});

// Serialize increments from simultaneous flights in different tabs.
let pending = Promise.resolve();
chrome.runtime.onMessage.addListener(({ command, ship, tabId, delta }, sender, reply) => {
  if (command === "credit" && sender.id === chrome.runtime.id && delta) {
    pending = pending.then(async () => {
      const { totals } = await chrome.storage.local.get({totals:{}});
      const result = flightBook.merge(totals, delta);
      await chrome.storage.local.set({totals:result.totals});
      return result;
    }).catch(() => null);
    pending.then(reply);
    return true;
  }
  if (sender.url !== chrome.runtime.getURL("hangar.html")) return;
  control(tabId, command, ship).then(active => reply({ active }), () => reply({ unavailable: true }));
  return true;
});
