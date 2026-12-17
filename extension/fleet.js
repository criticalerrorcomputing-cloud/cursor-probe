globalThis.fleet = {
  probe: "Probe",
  fighter: "Fighter",
  "red-leader": "Red Leader",
  corvette: "Corvette",
  frigate: "Frigate",
  destroyer: "Destroyer",
  cruiser: "Cruiser",
  battlecruiser: "Battlecruiser",
  battleship: "Battleship",
  dreadnaught: "Dreadnaught",
  titan: "Titan"
};

// Capture the base fleet before the hangar adds locally imported cosmetics.
globalThis.pilotRanks = Object.entries({
  probe:0, fighter:5000, "red-leader":15000, corvette:30000, frigate:55000,
  destroyer:90000, cruiser:140000, battlecruiser:205000, battleship:290000,
  dreadnaught:400000, titan:550000
}).map(([id, distance], i) => ({id, distance, level:i+1}));
globalThis.pilotRank = totals => pilotRanks.findLast(r => r.distance <= (totals.distance || 0)) || pilotRanks[0];
globalThis.canFly = (id, totals) => pilotRanks.some(r => r.id === id && r.distance <= (totals.distance || 0));

globalThis.skinStore = {
  christmas: { name:"Christmas Probe", tier:"Limited", cents:50, size:310229,
    ends:Date.parse("2027-01-01T00:00:00-06:00"),
    handle:"cursor-probe-christmas", variant:57648580493476,
    hash:"7b5680eb4c6f7861cbbddd81cc139d2cfd9b608149887a2d3dc8768d0593132b" },
  "dragon": { name:"Dragon Titan", tier:"Legendary", cents:249, size:1452196,
    hash:"07771c1a99a7fa517f37c0322ba0941f3d43b49ae925c5484d3adfcd65edf96b" },
  "alien": { name:"Alien Cruiser", tier:"Legendary", cents:249, size:702224,
    hash:"6982239ddbd4c8abe8c5c0968e2f32d434e480c95a316453cdd5f7848b0e0471" },
  "neo-cyberpunk": { name:"Neo Cyberpunk Battleship", tier:"Uncommon", cents:99, size:627181,
    hash:"64cb37b02bcb3ae8d3fd09fe10a407ef82d57b9ecbe6d9409663f1c74321e821" },
  "police": { name:"Police Dreadnaught", tier:"Uncommon", cents:99, size:574024,
    hash:"0db987ed2924d8789538d39410b86b68e15e1aa2c39f8d0e9e38bf2bcda1f14b" },
  "commoditizer-fighter": { name:"Commoditizer Fighter", tier:"Common", cents:50, size:582885,
    hash:"1e2492c1363d4cbc2b75946e3cf4353d2667507e44f00d82b9b415719a7b268e" },
  "commoditizer-titan": { name:"Commoditizer Titan", tier:"Common", cents:50, size:595923,
    hash:"e7a76601a665f4bf2edc729cbe5dc446f4d35b2e0c4058f4999611b156252caa" },
};

// A skin is local model data. Check its exact content before parsing it.
globalThis.readSkin = async (text, expected) => {
  if (typeof text !== "string") return null;
  const ids = Object.keys(skinStore).filter(id =>
    (!expected || id === expected) && skinStore[id].size === text.length);
  if (!ids.length) return null;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
  const id = ids.find(key => skinStore[key].hash === hex);
  if (!id) return null;
  const data = JSON.parse(text);
  return data.skin === id ? data : null;
};

// Only aggregate counters are kept. Never store URLs, page text or positions.
globalThis.flightBook = {
  // Chrome clears runtime.id in already-injected scripts on extension reload.
  // Only a hangar that started standalone may ever use the in-memory book.
  extensionId: globalThis.chrome?.runtime?.id,
  connected() {
    return !this.extensionId || globalThis.chrome?.runtime?.id === this.extensionId;
  },
  badges: [
    ["First Contact", "Complete a landing", "landings", 1],
    ["Good Bot", "Pet Probe", "pets", 1],
    ["Speed Demon", "Boost for 5 seconds", "boost", 5],
    ["Flying Colors", "Fly 2,000 px with wingmen", "formation", 2000],
    ["Light Show", "Fire 50 pulses", "shots", 50],
    ["Tiny Concert", "Let Probe finish 3 songs", "songs", 3],
    ["Power Saver", "Let Probe take a nap", "naps", 1],
    ["One Million Pixels", "Fly 1,000,000 px", "distance", 1000000]
  ],
  totals: {},
  merge(previous, delta) {
    const totals = {};
    for (const key of ["landings","pets","boost","formation","shots","songs","naps","distance","seconds"]) {
      const value = delta[key];
      totals[key] = (previous[key] || 0) + (Number.isFinite(value) && value > 0 ? value : 0);
    }
    const unlocked = this.badges.filter(([, , key, goal]) =>
      (previous[key] || 0) < goal && totals[key] >= goal).map(([name]) => name);
    const rank = pilotRank(totals);
    const levelUp = rank.level > pilotRank(previous).level ? rank : null;
    return {totals, unlocked, levelUp};
  },
  async credit(delta) {
    if (this.extensionId) {
      if (!this.connected()) return null;
      return chrome.runtime.sendMessage({command:"credit", delta});
    }
    const result = this.merge(this.totals, delta);
    this.totals = result.totals;
    this.onchange?.(result.totals);
    return result;
  }
};
