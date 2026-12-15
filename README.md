# Cursor Probe

Fly [Critical Error Computing’s](https://www.criticalerrorcomputing.com/) little 3D Probe across a Chrome tab. Steer the reticle, release the arrows and watch **Target Locked** appear. Probe turns and banks toward the new position at a constant 210 CSS pixels per second. He parks just beside the hotspot so you can still see it.

## Try it

1. [Download the current build](https://github.com/criticalerrorcomputing-cloud/cursor-probe/archive/refs/heads/main.zip) and extract it.
2. For a quick flight without installing anything, open `extension/hangar.html` in Chrome and click **Launch Probe**.
3. To fly on websites, go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select the extracted `extension` folder containing `manifest.json`.
4. On a regular website, open **Cursor Probe** from the Extensions menu and click **Launch Probe**. You can also use **Alt + Shift + P** if Chrome assigned the shortcut.

Tap an arrow for a four-pixel nudge or hold two to steer diagonally. Release to lock. **Esc** docks the ship and gives the arrows back to the page. Text fields keep their normal editing keys. The reticle is visual and leaves your real mouse and clicks alone.

## How it works

The extension runs only when launched in a tab. Chrome protects its own pages and the Web Store from extension injection. Reloading or leaving the document ends the flight. The ship picker saves your choice locally. There is no analytics code or remote asset loading.

The model, textures and targeting artwork are packaged with the extension. A small canvas renderer draws the ship when its orientation changes. Movement uses elapsed time independently of pose rendering.

To work on the extension, clone this repository and load `extension/` unpacked. No build step is needed. After editing, reload the extension in Chrome and refresh your test tab.
