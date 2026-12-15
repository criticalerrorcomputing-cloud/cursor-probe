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

// Only accept the exact data file from CEC. Never load scripts from a pack.
globalThis.readChristmas = async text => {
  if (typeof text !== "string" || text.length !== 310229) return null;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
  if (hex !== "7b5680eb4c6f7861cbbddd81cc139d2cfd9b608149887a2d3dc8768d0593132b") return null;
  return JSON.parse(text);
};

// Only aggregate counters are kept. Never store URLs, page text or positions.
globalThis.flightBook = {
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
    return {totals, unlocked};
  },
  async credit(delta) {
    if (globalThis.chrome?.runtime?.id) return chrome.runtime.sendMessage({command:"credit", delta});
    const result = this.merge(this.totals, delta);
    this.totals = result.totals;
    this.onchange?.(result.totals);
    return result.unlocked;
  }
};
