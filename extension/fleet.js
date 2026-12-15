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
