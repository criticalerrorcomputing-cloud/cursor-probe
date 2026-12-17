# Cursor Probe

Fly [Critical Error Computing’s](https://www.criticalerrorcomputing.com/) little 3D Probe across a Chrome tab. Choose a flight mode below the speed slider. Chrome remembers your selection and applies it to flights already in progress.

- **Explore · arrows only** keeps the targeting reticle on your mouse while Probe stays parked. Steer him with the arrows or hold the left mouse button on his body and drag him. He rounds corners and levels out in place when you release the arrows. You can point at one thing and fly somewhere else. Switching into Explore during flight parks him right where he is.
- **Mouse + arrows** is the default. Move the mouse or steer the reticle with the arrow keys. When you stop, **Target Locked** appears. Probe keeps flying until he lands directly on the hotspot, facing forward.

The reticle replaces the mouse arrow during flight. Over a hand or text I-beam the reticle steps aside. Docking restores the website’s original cursor.

![Probe stays parked while the reticle locks onto the mouse in Explore](explore.png)

Set **Speed** at the top of the popup from 0.5× to 3×. The slider adjusts both flight and held-arrow steering. At 1× the ship travels at 210 CSS pixels per second. Short blue trails follow every flight and fade on landing.

### Flying with a companion

- **Pet Probe** by clicking him in the hangar. He’ll roll over and say hello. You can also click him when he’s parked on an empty part of a page. Page clicks still pass through. The roll respects reduced motion.
- **Wander when idle** gives Probe ten seconds to settle. He then glides around for about a minute, easing into each flight and slowing down to land. Every 15 seconds he pauses for a quip or a silent “♪ doo doo doo ♫” before eventually finding a place to nap. Move the mouse or steer to take over. Explore pauses wandering and restores your preference when you return to Mouse + arrows. Wandering starts disabled if the system requests reduced motion.
- **Wingmen** adds two miniature copies of your current ship. Each leaves a short blue trail that follows its own path through turns and doubles in length and turns gold on boost. Both tuck in at screen edges. This starts off and works with every ship.
- **Flight log** shows distance, flight time, pulses and eight achievements. Try petting Probe, boosting for five seconds or flying 2,000 pixels in formation. Website flights and the extension’s flight preview share one log in this Chrome profile. The level bar, achievements and base ship unlocks all use that log. Opening the standalone HTML file outside Chrome’s extension uses temporary progress.

![Probe and two wingmen flying in formation](formation.png)

### While steering with the arrows

- Hold **Left Shift** to double the selected ship speed. The blue streaks turn gold and stretch to twice their length. Each ship leaves trails from its own engine openings as it pitches and banks.
- Tap **Space** to fire along the ship’s visible heading. Hold it for continuous fire. During a turn, each pulse follows the nose at the moment it leaves the ship. If Probe faces straight out of the screen, the first pulse follows the steering direction.
- Hold an arrow against the edge of the window to scroll. Two arrows scroll diagonally at a corner. Scrolling starts under the ship in Explore and under the reticle in Mouse + arrows. A scrollable panel moves first, then the page. Release the arrows to stop scrolling.

Release the arrows to end these actions. Parking the mouse or dragging Probe to an edge never starts a scroll. With mouse steering, Shift and Space keep their normal browser behavior. The effects work on all 11 ships. Ordinary clicks pass through the ship. Dragging Probe in Explore suppresses the click on drop.

![Probe boosting with gold streaks and firing pink pulses in the hangar preview](preview.png)

![All 11 ships cruising left and boosting right](drift.png)

## Try it

1. [Download the current build](https://github.com/criticalerrorcomputing-cloud/cursor-probe/archive/refs/heads/main.zip) and extract it.
2. For a quick flight without installing anything, open `extension/hangar.html` in Chrome and click **Launch Probe**.
3. To fly on websites, go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select the extracted `extension` folder containing `manifest.json`.
4. On a regular website, open **Cursor Probe** from the Extensions menu and click **Launch Probe**. **Alt + P** also launches or docks your last selection. If the shortcut is taken, assign one at `chrome://extensions/shortcuts`.

Tap an arrow for a four-pixel nudge or hold two to steer diagonally. Release to lock. **Esc** docks the ship and gives the arrows back to the page. Text fields keep their normal editing keys. Your mouse clicks pass through the ship to the website.

On Chrome's built-in New Tab page and other protected pages, choose **Open flight preview**. Your selected ship launches in a separate tab. Your normal New Tab page stays in place.

## Play Critical Error Invasion

Launch a ship and click **Start Game** on the level bar. Raised controls, artwork and individual words lift off the page. Shoot the drifting pieces, then clear both halves of each one. A CEC PC flies in at the end of each wave, transforms and starts hunting your ship. The panels underneath stay intact until you clear the foreground and defeat Big Titan. Then the background breaks into 72 triangular shards.

![Words lifting from the page, Dreadnaught transforming, Big Titan over the empty panels and the first background shards](invasion.png)

| Control | Action |
| --- | --- |
| ← / → or A / D | Turn |
| ↑ or W | Thrust, then coast on release |
| ↓ or S | Brake |
| Shift + thrust | Boost |
| Space | Fire in the direction you're facing |
| P | Pause or resume |
| Esc | Leave the game and resume normal flight |

Your shots count across the glow of each pulse, with a little extra reach against split fragments. You can hit a boss at its outer ring once combat begins. To dodge a charge, move the center of your ship clear of the marked circle. Your antennae and exhaust can pass through danger safely.

Fight Destroyer, Titan, Cruiser, Dreadnaught and Battlecruiser in that order. Big Titan fires alternating rings and aimed volleys. Survive to break through the backdrop into endless mode. Scores and medals are for the current run. Normal flight progression resumes after you exit.

The game builds pieces locally from the visible area when you start. It groups words into short phrases on dense pages and approximates complex artwork on the flying pieces. It skips forms, editable fields and embedded frames. The game restores the page on defeat or exit. No sign-in or additional Chrome permissions are needed.

## Update an unpacked installation

Extract the latest [Cursor-Probe.zip](https://github.com/criticalerrorcomputing-cloud/cursor-probe/releases/latest/download/Cursor-Probe.zip) over the existing extension folder. Click **Reload extension** in the popup, then refresh your website. If upgrading from 0.2.0, use the circular reload arrow on the Cursor Probe card at `chrome://extensions` the first time.

Windows users can optionally put both files from [windows](windows/) beside the installed `manifest.json`. Double-click **Update Cursor Probe.cmd** to check the latest release, verify the ZIP against GitHub's SHA-256 digest and update the installed files. The helper runs only when you open it. If Windows blocks the script, use the ZIP instructions above.

Keep the same unpacked folder and Chrome profile. Removing the extension clears its local data. Starting with 0.15.3, **Reload extension** asks running flights to save and dock first. When updating from an earlier build, refresh any tabs that still had a ship flying to clear the old overlay. A disconnected tab in older versions could display repeat unlocks and count distance that never reached the log.

## Pick a ship

Start with **Probe**. Each pilot level adds a free ship. Flight distance already in your log counts, including flights before you updated. Use the chevrons to preview any ship. A locked ship shows the distance remaining and keeps your previous launch selection. Once it unlocks, select **Launch** or **Switch to**. Red Leader is a red finish on the Fighter hull.

The small bar starts in the bottom-left corner. It shows your level, the next ship and your progress. Drag the six-dot tab, any part of the bar or the unlock card to move the whole display. Chrome remembers the position across flights in this profile. The card opens below the bar when there’s too little room above it.

Each level reveals a new ship with a burst of sparks. Your current ship keeps flying. Switch to the new one in the hangar whenever you like. Ordinary clicks on the bar and card pass through to the page, except on the grip itself. Reduced motion keeps the reveal still. After you earn Titan, the bar turns gold and reads **MAX**.

![Level 2 unlocks Fighter, with the next progress bar pointing to Red Leader](level-up.png)

| Level | Ship | Total pixels flown |
| ---: | --- | ---: |
| 1 | Probe | 0 |
| 2 | Fighter | 5,000 |
| 3 | Red Leader | 15,000 |
| 4 | Corvette | 30,000 |
| 5 | Frigate | 55,000 |
| 6 | Destroyer | 90,000 |
| 7 | Cruiser | 140,000 |
| 8 | Battlecruiser | 205,000 |
| 9 | Battleship | 290,000 |
| 10 | Dreadnaught | 400,000 |
| 11 | Titan | 550,000 |

Both versions of Probe share the 13,388-triangle CEC hull to keep the painted panels and striped antennas aligned. The other ships use 2,388 to 3,191 triangles each.

![The ship models rendered at hangar and flight sizes](fleet.png)

## Optional skins

Open **Skins store** under Launch or Dock. Select a skin to see its price, a rotating preview and three fixed angles. Choose **Owned** to show only imported skins. Imported skins fly at any level and leave your base ship progress unchanged. Levels award ships only.

Christmas Probe and the two Commoditizers are $0.50 each. Police and Neo Cyberpunk are $0.99 each. Dragon Titan and Alien Cruiser are $2.49 each. Prices are in USD. The Christmas offer in the extension runs through December 31, 2026 at 11:59 p.m. Central. Owners can keep flying after the offer ends.

![Skins store showing Christmas Probe and six fleet skins](skins.png)

**Buy** checks the CEC listing and opens the Shopify cart with one copy of the selected skin. Review your cart before paying. The six upcoming designs are previews until sales open. Dragon Titan leaves fiery trails with floating embers. Alien Cruiser glows and leaves green droplets. Both boost in gold.

Save the original `.cecskin.json` from your order email. Open **Skins store → Import skin** and choose that file in the new tab. The skin joins the ship picker and appears as **Owned** in the store. Select it there to use it, or switch ships in the hangar. Keep your file to reinstall on another device.

The extension checks the file's SHA-256 digest before reading its model and textures. The file stays in local extension storage. The standalone HTML preview keeps imports only until you close or refresh it. No payment details enter the extension.

## How it works

Read the [privacy policy](PRIVACY.md) for details about permissions, local storage and optional purchases.

The extension runs only when launched in a tab. Chrome protects its own pages and the Web Store from extension injection. Reloading or leaving the document ends the flight. Your ship, preferences and flight totals are saved locally. For curious remarks Probe checks only whether a spot has a button, link or image. The flight log never records sites, text, links or pointer locations. There is no analytics code. Previews are bundled locally. Only **Buy** contacts the CEC store, first checking the public listing without cookies or page information and then opening your cart in a new tab.

The free models, textures and targeting artwork are packaged with the extension. A small canvas renderer draws the ship when its orientation changes. Movement uses elapsed time independently of pose rendering.

To work on the extension, clone this repository and load `extension/` unpacked. No build step is needed. After editing, reload the extension in Chrome and refresh your test tab.

## Run the checks

With Node.js 22 or newer, run these from the repository root.

```sh
npm install --no-save playwright
npx playwright install chromium
node --test tests/chrome.cjs tests/invasion.cjs tests/progress.cjs
```

To use an existing Chrome for Testing installation, set `CHROME_PATH` to its executable. The tests launch a disposable headless profile. A test-only copy has permission to run on a simulated loopback page so the popup can launch without pressing a browser toolbar button. The distributed extension uses `activeTab`.

The tests check wingmen, naps, petting, achievement persistence, cart links, ship switching, mouse and arrow steering, scrolling in nested panels and on the page, boost trails, firing, exact landing, click-through, keyboard focus, resizing, the New Tab preview and cleanup. Simulated 30, 60, 90 and 144 Hz frame schedules check shot alignment during turns, normal and boosted travel distances and zero pending animation frames at rest.

The game checks also run the unmodified local preview and use a disposable test build to advance through all six transformations, boss combat, endless mode, replay and page restoration.

## Preparing models

The optional offline converter requires the separate original CEC clean GLB files with embedded textures, or `titan-rigged.glb` for Titan. Install `three@0.183`, `three-mesh-bvh@0.9.15`, `sharp@0.34` and `meshoptimizer@1.0.1`. Run `node tools/pack.cjs <models-directory> fighter` from the repository root to repack Fighter. Probe uses `node tools/pack-probe.cjs <path-to-probe.glb>` to preserve the original panel boundaries.

The converter welds positions on a copy of the hull and simplifies that copy. Each new triangle gets its own padded texture region. For each sample, the converter finds the nearest point on the original surface and uses that face’s texture coordinates to transfer the original paint. The resulting model and color map load without a network request.

After rebuilding a boss hull, run `node tools/pack-invasion.cjs <showroom-assets-directory>` with the original CEC `*-transform-sm.webp` animations. It packages 72 frames per PC inside the corresponding model file. The released models already include them.
