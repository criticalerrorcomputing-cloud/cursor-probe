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
  if (!Object.hasOwn(fleet, ship)) ship = "probe";
  await chrome.scripting.executeScript({
    target,
    files: ["models/" + ship + ".js", "renderer.js", "reticles.js", "flight.js"]
  });
  const [{ result }] = await chrome.scripting.executeScript({
    target, func: () => globalThis.cursorProbe.start(globalThis.cursorProbeAsset)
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

chrome.runtime.onMessage.addListener(({ command, ship, tabId }, sender, reply) => {
  if (sender.url !== chrome.runtime.getURL("hangar.html")) return;
  control(tabId, command, ship).then(active => reply({ active }), () => reply({ unavailable: true }));
  return true;
});
