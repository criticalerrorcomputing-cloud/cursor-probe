// Runs in the extension's isolated world or in the standalone hangar.
globalThis.cursorProbe = (() => {
  const SHIP_SPEED = 210; // CSS pixels per second, including diagonals
  const BOOST = 2;
  const PULSE_SPEED = 1100;
  const PULSE_INTERVAL = 165;
  const AIM_SPEED = 480;
  const EDGE = 10;
  const SCROLL_SPEED = 480;
  const MOUSE_REST_MS = 140;
  const arrows = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
  const clamp = (v, min, max) => Math.max(min, Math.min(v, max));
  const inset = (v, size, pad) => size <= pad*2 ? size/2 : clamp(v, pad, size-pad);
  const editing = e => e.composedPath().some(el => el.isContentEditable ||
    el.matches?.('input,textarea,select,[role="textbox"],[role="combobox"],[role="slider"],[role="spinbutton"],[role="listbox"],[role="menu"],[role="grid"]'));

  // Measure the wake along the actual path so changing cruise speed or
  // display refresh rate doesn't change its length. Fade it on touchdown.
  function createTrail(canvas) {
    const length = 116, radius = length*2+18;
    const samples = [];
    canvas.hidden = true;
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = canvas.height = Math.round(radius*2*scale);
    canvas.style.width = canvas.style.height = radius*2 + "px";
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.lineCap = "round";
    let distance = 0, head, gold = false;
    return (now, x, y, boosting, dx, dy) => {
      const travel = Math.hypot(dx,dy);
      if (head && now-head.time >= 220) {
        head = null;
        samples.length = 0;
      }
      if (travel) {
        gold = boosting;
        const nx = -dy/travel, ny = dx/travel;
        if (!head) samples.push({x:x-dx, y:y-dy, nx, ny, distance});
        distance += travel;
        head = {x,y,nx,ny,distance,time:now};
        // Bound the number of segments even on high-refresh displays.
        if (distance-samples.at(-1).distance >= 3) samples.push(head);
        while (samples.length > 1 && distance-samples[1].distance > length*2) samples.shift();
      }
      canvas.hidden = !head;
      if (!head) return false;
      const left = head.x-radius, top = head.y-radius;
      canvas.style.transform = "translate3d(" + left + "px," + top + "px,0)";
      ctx.clearRect(0, 0, radius*2, radius*2);
      const fade = 1-(now-head.time)/220;
      const glow = ctx.createRadialGradient(radius, radius, 0, radius, radius, 34);
      glow.addColorStop(0, gold ? "#fffbd6" : "#c7ffff");
      glow.addColorStop(.42, gold ? "#ffb800bb" : "#10acffbb");
      glow.addColorStop(1, gold ? "#ff760000" : "#194dff00");
      ctx.globalAlpha = fade;
      ctx.fillStyle = glow;
      ctx.fillRect(radius-34, radius-34, 68, 68);
      for (const offset of [-10, 0, 10]) {
        const span = length*(gold ? 2 : 1)*(offset ? .77 : 1);
        let b = head;
        for (let i = samples.length-1; i >= 0; i--) {
          const a = samples[i];
          if (a === b) continue;
          const energy = 1-(distance-b.distance)/span;
          if (energy <= 0) break;
          const fraction = Math.min(1, energy*span/(b.distance-a.distance));
          ctx.beginPath();
          ctx.moveTo(b.x-left + offset*b.nx, b.y-top + offset*b.ny);
          ctx.lineTo(b.x-left + (a.x-b.x)*fraction + offset*a.nx,
                     b.y-top + (a.y-b.y)*fraction + offset*a.ny);
          ctx.globalAlpha = .23*energy*fade;
          ctx.strokeStyle = gold ? "#ff8200" : "#134bff";
          ctx.lineWidth = 14*energy;
          ctx.stroke();
          ctx.globalAlpha = .91*energy*fade;
          ctx.strokeStyle = gold ? "#ffca0b" : "#009eff";
          ctx.lineWidth = 5*energy;
          ctx.stroke();
          ctx.strokeStyle = gold ? "#fff8ad" : "#bafaff";
          ctx.lineWidth = (offset ? 1.5 : 2.5)*energy;
          ctx.stroke();
          b = a;
        }
      }
      return true;
    };
  }
  let session;
  function stop() {
    session?.abort();
    session = null;
  }

  async function start(asset, options = {}) {
    stop();
    const controller = new AbortController();
    const { signal } = controller;
    session = controller;
    session.ship = asset.skin || asset.id;
    const host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;overflow:hidden!important";
    const root = host.attachShadow({ mode: "open" });
    const css = new CSSStyleSheet();
    css.replaceSync(`
      * { position:absolute; top:0; left:0; pointer-events:none; user-select:none }
      .ship { width:80px; height:80px; margin:-40px; filter:drop-shadow(0 3px 4px #04001299) }
      .wing { width:42px; height:42px; margin:-21px; filter:drop-shadow(0 1px 3px #60baffaa) }
      .wing.gold { filter:drop-shadow(0 1px 4px #ffb327bb) }
      .ship.asleep, .wing.asleep { filter:brightness(.52) saturate(.6) drop-shadow(0 2px 3px #100a26aa) }
      .medal { left:auto; top:auto; bottom:16px; right:16px; color:#ffe6a7;
        border:1px solid #bd9859; border-radius:9px; padding:7px 12px; background:#171222f5;
        font:600 13px/18px "Segoe UI",sans-serif; box-shadow:0 3px 12px #05021255 }
      .pulse { width:39px; height:5px; margin:-2.5px -39px; transform-origin:right center;
        border-radius:100%; background:linear-gradient(90deg,transparent,#ff197c 35%,#fff7ef 88%);
        filter:drop-shadow(0 0 2px #ff0b87) drop-shadow(0 0 5px #ff0070) }
      .pulse::after { content:""; position:absolute; right:-2px; top:-1px; width:12px; height:7px;
        border-radius:50%; background:white; box-shadow:0 0 4px 2px #ff5cae }
      .aim { width:32px; height:32px; margin:-16px; background:url("${cecReticles[0]}") }
      .aim.locked { background-image:url("${cecReticles[1]}") }
      .bubble { box-sizing:border-box; width:max-content; max-width:min(260px,95vw);
        padding:7px 12px; background:#120e24f7; border:1px solid #a890f7; border-radius:11px;
        color:#fff4ff; box-shadow:0 3px 12px #06042040; text-align:center;
        font:600 13px/18px "Segoe UI",sans-serif; transform:translate(-50%,-50%) }
      .bubble::after { content:""; position:absolute; bottom:-5px; left:calc(50% - 5px);
        width:8px; height:8px; background:#120e24; border:solid #a890f7; border-width:0 1px 1px 0;
        transform:rotate(45deg) }
      .bubble.song { color:#92eeff; letter-spacing:.04em }
      .bubble[data-mood=happy]:not(.song) { color:#ffb2dc }
      .bubble[data-mood=curious]:not(.song) { color:#8eecff }
      .bubble[data-mood=festive]:not(.song) { color:#9cf8c0 }
      .bubble[data-mood=mischievous]:not(.song) { color:#ffda7c }
      .label { box-sizing:border-box; width:122px; height:22px; margin:-11px -61px;
        color:#ff70b6; background:#100c1af2; border:1px solid #ff3398ad; border-radius:3px;
        box-shadow:0 2px 6px #09061b55; text-align:center; white-space:nowrap;
        font:600 11px/20px Consolas,monospace; letter-spacing:.12em; text-transform:uppercase }
      .bracket { box-sizing:border-box; border:2px solid #ff48a6; border-radius:5px;
        filter:drop-shadow(0 0 2px #260a1c);
        clip-path:polygon(0 0,12px 0,12px 12px,calc(100% - 12px) 12px,calc(100% - 12px) 0,100% 0,
          100% 12px,calc(100% - 12px) 12px,calc(100% - 12px) calc(100% - 12px),100% calc(100% - 12px),
          100% 100%,calc(100% - 12px) 100%,calc(100% - 12px) calc(100% - 12px),12px calc(100% - 12px),
          12px 100%,0 100%,0 calc(100% - 12px),12px calc(100% - 12px),12px 12px,0 12px) }
    `);
    root.adoptedStyleSheets = [css];
    const element = (tag, name) => {
      const node = document.createElement(tag);
      node.className = name;
      root.append(node);
      return node;
    };
    const bracket = element("div", "bracket");
    const showTrail = createTrail(element("canvas", "boost"));
    const pulses = new Set();
    const wings = [-1, 1].map(side => {
      const node = element("canvas", "wing");
      node.hidden = true;
      node.width = node.height = 112;
      return {node, side, ctx:node.getContext("2d")};
    });
    const ship = element("canvas", "ship");
    const aim = element("div", "aim");
    const label = element("div", "label");
    const bubble = element("div", "bubble");
    const medal = element("div", "medal");
    medal.hidden = true;
    bubble.hidden = true;
    label.textContent = "Target Locked";
    ship.width = ship.height = 216;
    // Both Probe antenna tips need room when banked into a turn.
    if (asset.id === "probe") {
      ship.width = ship.height = 280;
      ship.style.cssText = "width:104px;height:104px;margin:-52px";
    }
    const storage = globalThis.chrome?.storage;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let speed = 1, explore = !reduced, wingmen = false;
    let draw;
    try {
      draw = await createShip(ship, asset);
      if (storage) options = await storage.local.get({ speed, explore, wingmen, arrowsOnly:false });
    } catch (error) {
      if (!signal.aborted) stop();
      throw error;
    }
    if (signal.aborted) return null;
    document.documentElement.append(host);
    const keys = new Set();
    let arrowsOnly = options.arrowsOnly === true;
    let leftShift = false, spaceCaptured = false, firing = false, nextShot = 0;
    let x = innerWidth/2, y = innerHeight/2, mouseUntil = 0;
    // x/y steer the ship. In Explore the sight has its own mouse position.
    let cursorX = x, cursorY = y, grab = null, dropClick = null;
    let scrollRemainderX = 0, scrollRemainderY = 0;
    let sx = arrowsOnly ? x : Math.max(40, x-235);
    let sy = arrowsOnly ? y : Math.min(innerHeight-40, y+115);
    let yaw = .6, tilt = -.2, bank = 0;
    let last = performance.now(), heldSince = last, raf = 0;
    let painted = null, nextPaint = 0, cost = 0, rate = 60, scanned = false;
    let delta = {}, lastSave = last, medalTimer, inFlight = false;
    function count(key, amount = 1) {
      delta[key] = (delta[key] || 0) + amount;
    }
    async function save() {
      if (!Object.keys(delta).length) return;
      const batch = delta;
      delta = {};
      lastSave = performance.now();
      try {
        const earned = storage ? await chrome.runtime.sendMessage({command:"credit", delta:batch}) :
          await flightBook.credit(batch);
        if (!earned?.length || signal.aborted || document.hidden) return;
        medal.textContent = "★ " + earned.join(" · ");
        medal.hidden = false;
        clearTimeout(medalTimer);
        medalTimer = setTimeout(() => { medal.hidden = true; }, 2600);
      } catch {
        // Reloading an unpacked extension can invalidate the old tab's port.
      }
    }

    // Copy the leader's last raster only on pose changes. A damped heading
    // lets both escorts bank around turns without two extra 3D renders.
    let course = Math.atan2(y-sy, x-sx), wingPose;
    function formation(dx, dy, dt, boosting) {
      if (!wingmen) return;
      if (dx || dy) {
        const change = Math.atan2(dy,dx)-course;
        course += Math.atan2(Math.sin(change), Math.cos(change))*(1-Math.exp(-dt*10));
      }
      const vx = Math.cos(course), vy = Math.sin(course);
      for (const wing of wings) {
        const {node, side, ctx} = wing;
        if (wingPose !== painted) {
          ctx.clearRect(0,0,node.width,node.height);
          ctx.drawImage(ship,0,0,node.width,node.height);
        }
        const ax = -vx*62 - side*vy*44, ay = -vy*62 + side*vx*44;
        // Tuck the V toward the middle at the viewport boundary.
        const edgeX = sx < 85 ? 1 : sx > innerWidth-85 ? -1 : 0;
        const edgeY = sy < 85 ? 1 : sy > innerHeight-85 ? -1 : 0;
        let ox = ax, oy = ay;
        if (edgeX && edgeY) {
          ox = edgeX*(side < 0 ? 35 : 84);
          oy = edgeY*(side < 0 ? 84 : 35);
        } else if (edgeX) {
          ox = edgeX*58; oy = side*45;
        } else if (edgeY) {
          ox = side*45; oy = edgeY*58;
        }
        const ease = node.hidden || (!dx && !dy) ? 1 : 1-Math.exp(-dt*14);
        wing.x = (wing.x || 0)*(1-ease) + ox*ease;
        wing.y = (wing.y || 0)*(1-ease) + oy*ease;
        place(node, inset(sx+wing.x, innerWidth, 22), inset(sy+wing.y, innerHeight, 22));
        node.classList.toggle("gold", boosting);
        node.classList.toggle("asleep", sleeping);
        node.hidden = false;
      }
      wingPose = painted;
    }

    // Pick a mood and a short observation. The two halves of each group
    // can be mixed without reading the site's words, images or links.
    const chatter = {
      happy: [
        ["Nice orbit!", "Perfect landing.", "Engines purring.", "Wings level.", "Found my lucky pixel.", "Smooth sailing.", "No dents!"],
        ["High five?", "Beep beep!", "Again?", "I love this job.", "Thanks, captain.", "Did you see that?"]
      ],
      curious: [
        ["A little mystery.", "Something glitters.", "A faint signal!", "One odd pixel.", "Uncharted space.", "A tiny speck!", "An echo!"],
        ["Is it friendly?", "I'm intrigued.", "Worth a closer look.", "Could be snacks.", "I shall investigate.", "Is that a moon?"]
      ],
      bored: [
        ["Still on patrol.", "Nothing to report.", "All quiet.", "Room to spare.", "No aliens yet.", "Nobody's home.", "Another lap done."],
        ["Tea break?", "Time for a lap.", "I miss asteroids.", "Where's the fun?", "I'll count pixels.", "I'll hum a bit."]
      ],
      mischievous: [
        ["I moved a pixel.", "I hid the moon.", "I beeped twice.", "I stole a byte.", "I raced a comet.", "I skipped a lap.", "I ate a cookie."],
        ["You saw nothing.", "Totally legal.", "Our little secret.", "Oops.", "Blame the cat.", "Worth it."]
      ],
      festive: [
        ["Sleigh mode on.", "Santa's on comms.", "The bells are back.", "Snow on the radar!", "Reindeer ahead.", "Lights all green."],
        ["Ho ho whoosh!", "Pass the cocoa.", "Mind the tinsel.", "Deck the hulls!", "Merry flyby!", "Jingle all the way."]
      ]
    };
    const pick = list => list[Math.floor(Math.random()*list.length)];
    let lastMood = "", sleeping = false, songs = 0, petAt = null, petTimer;
    function quip() {
      const seasonal = asset.skin === "christmas" || new Date().getMonth() === 11;
      const moods = Object.keys(chatter).filter(m => m !== lastMood && (seasonal || m !== "festive"));
      lastMood = trip.topic ? "curious" : pick(moods);
      bubble.dataset.mood = lastMood;
      if (trip.topic === "button") return pick(["A button! I'll resist.", "I bet it goes beep.", "Tempting. Your call, captain."]);
      if (trip.topic === "a") return pick(["A shortcut through space?", "Where does this portal go?", "You go first."]);
      if (trip.topic === "img") return pick(["Frame-worthy!", "Do I look good in this light?", "A window to another world."]);
      if (Math.random() < .03) return pick([
        "My other ship is a Dreadnaught.",
        "Psst. The stars are pixels too.",
        "I found the missing semicolon.",
        "Houston, we have a purr."
      ]);
      return chatter[lastMood].map(pick).join(" ");
    }
    let trip = null, timer = 0;
    function later(delay, action) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = 0;
        if (signal.aborted || !host.isConnected) return stop();
        if (!document.hidden && explore && !arrowsOnly) action();
      }, delay);
    }
    function wander(song = false) {
      const angle = Math.random()*Math.PI*2;
      const length = 190 + Math.random()*160;
      const dest = (pos, delta, size, pad) => {
        const next = inset(pos+delta, size, pad);
        return Math.abs(next-pos) < Math.abs(delta)*.5 ? inset(pos-delta, size, pad) : next;
      };
      trip = { x:dest(sx, Math.cos(angle)*length, innerWidth, 130),
               y:dest(sy, Math.sin(angle)*length, innerHeight, 105), song };
      if (!song) {
        // A few point samples once per trip. Only inspect element type.
        for (let i=0; i<4; i++) {
          const px = inset(i ? Math.random()*innerWidth : trip.x, innerWidth, 130);
          const py = inset(i ? Math.random()*innerHeight : trip.y, innerHeight, 105);
          const d = Math.hypot(px-sx, py-sy);
          if (d < 120 || d > 410) continue;
          const topic = document.elementFromPoint(px,py)?.closest("button,a[href],img")?.localName;
          if (topic) { trip = {x:px,y:py,topic}; break; }
        }
      }
      bubble.hidden = true;
      wake();
    }
    function nap() {
      trip = { x:inset(sx < innerWidth/2 ? 90 : innerWidth-90,innerWidth,60),
        y:inset(innerHeight-75,innerHeight,60), nap:true };
      wake();
    }
    function lightUp() {
      sleeping = false;
      ship.classList.remove("asleep");
      bubble.hidden = true;
    }
    function say(text) {
      bubble.textContent = text;
      bubble.hidden = false;
      bubble.classList.toggle("song", !!trip?.song);
      bubble.style.left = inset(sx, innerWidth, bubble.offsetWidth/2 + 6)+"px";
      bubble.style.top = Math.max(30, sy-70)+"px";
    }
    function sing(beat = 1) {
      say("♪ " + "doo ".repeat(beat) + (beat === 3 ? "♫" : ""));
      if (beat < 3) later(430, () => sing(beat+1));
      else later(2100, () => {
        bubble.hidden = true;
        count("songs");
        save();
        later(9000, ++songs % 2 ? wander : nap);
      });
    }
    function rest() {
      if (timer || arrowsOnly || !explore || document.hidden || petAt !== null) return;
      if (!trip) later(10000, wander);
      else if (trip.nap) {
        sleeping = true;
        ship.classList.add("asleep");
        bubble.dataset.mood = "sleepy";
        say("Zzz…");
        count("naps");
        later(35000, () => { lightUp(); wander(); });
      }
      else if (trip.song) sing();
      else {
        say(quip());
        later(3100, () => wander(true));
      }
    }
    function manual() {
      clearTimeout(timer);
      timer = 0;
      if (petAt !== null) {
        clearTimeout(petTimer);
        petAt = null;
        bubble.hidden = true;
        wake();
      }
      if (!trip) return;
      trip = null;
      songs = 0;
      lightUp();
      scanned = false;
      wake();
    }
    controller.configure = prefs => {
      if (Number.isFinite(prefs.speed)) speed = clamp(prefs.speed, .5, 3);
      if (typeof prefs.arrowsOnly === "boolean" && prefs.arrowsOnly !== arrowsOnly) {
        endGrab();
        arrowsOnly = prefs.arrowsOnly;
        // Cancel an idle excursion or pointer chase right where the ship is.
        manual();
        x = sx;
        y = sy;
        mouseUntil = 0;
        scanned = false;
        wake();
      }
      if (typeof prefs.wingmen === "boolean" && prefs.wingmen !== wingmen) {
        wingmen = prefs.wingmen;
        for (const wing of wings) wing.node.hidden = true;
        wingPose = null;
        wake();
      }
      if (typeof prefs.explore === "boolean" && prefs.explore !== explore) {
        explore = prefs.explore;
        manual();
        wake();
      }
    };
    if (Number.isFinite(options.speed)) speed = clamp(options.speed, .5, 3);
    if (typeof options.explore === "boolean") explore = options.explore;
    wingmen = options.wingmen === true;
    if (storage) {
      const changed = (updates, area) => {
        if (area === "local") controller.configure({
          speed:updates.speed?.newValue, explore:updates.explore?.newValue,
          wingmen:updates.wingmen?.newValue, arrowsOnly:updates.arrowsOnly?.newValue
        });
      };
      storage.onChanged.addListener(changed);
      signal.addEventListener("abort", () => storage.onChanged.removeListener(changed));
    }

    function place(node, px, py) {
      node.style.transform = "translate3d(" + px + "px," + py + "px,0)";
    }

    // Mark the control under the hotspot without focusing or modifying it.
    function scan(px, py) {
      bracket.hidden = true;
      const hit = document.elementFromPoint(px, py)?.closest(
        'a[href],button,summary,input,select,textarea,[role="link"],[role="button"],[role="tab"]');
      if (!hit || hit.closest('[inert],:disabled,[aria-disabled="true"]')) return;
      const rect = hit.getBoundingClientRect();
      if (rect.width > innerWidth*.85 || rect.height > innerHeight*.65) return;
      place(bracket, rect.left-4, rect.top-4);
      bracket.style.width = rect.width+8 + "px";
      bracket.style.height = rect.height+8 + "px";
      bracket.hidden = false;
    }

    function direction() {
      const dx = Number(keys.has("ArrowRight")) - Number(keys.has("ArrowLeft"));
      const dy = Number(keys.has("ArrowDown")) - Number(keys.has("ArrowUp"));
      const length = Math.hypot(dx, dy) || 1;
      return [dx/length, dy/length];
    }

    function steer(distance, seconds = 0) {
      const [vx, vy] = direction();
      // Exclude desktop scrollbars so the hotspot stays over page content.
      const viewport = document.compatMode === "BackCompat" ? document.body : document.documentElement;
      const width = Math.min(viewport?.clientWidth || innerWidth, innerWidth);
      const height = Math.min(viewport?.clientHeight || innerHeight, innerHeight);
      x = inset(x + vx*distance, width, EDGE);
      y = inset(y + vy*distance, height, EDGE);
      if (!seconds) return;
      const horizontal = vx < 0 ? x <= EDGE : vx > 0 && x >= width-EDGE;
      const vertical = vy < 0 ? y <= EDGE : vy > 0 && y >= height-EDGE;
      const amount = SCROLL_SPEED * Math.min(seconds, .05);
      scrollRemainderX = horizontal ? scrollRemainderX + vx*amount : 0;
      scrollRemainderY = vertical ? scrollRemainderY + vy*amount : 0;
      const left = Math.trunc(scrollRemainderX), top = Math.trunc(scrollRemainderY);
      scrollRemainderX -= left;
      scrollRemainderY -= top;
      if (left || top) scrollEdge(left, top);
    }

    function scrollEdge(left, top) {
      // Consume each axis in the nearest scrollable panel first. Only the
      // distance left over at its limit continues to an ancestor or the page.
      let el = document.elementFromPoint(x,y);
      while (el?.shadowRoot?.elementFromPoint) {
        const inner = el.shadowRoot.elementFromPoint(x,y);
        if (!inner || inner === el) break;
        el = inner;
      }
      while (el && el !== document.scrollingElement && (left || top)) {
        const canX = left && el.scrollWidth > el.clientWidth;
        const canY = top && el.scrollHeight > el.clientHeight;
        if (canX || canY) {
          const style = getComputedStyle(el);
          const dx = canX && /^(auto|scroll|overlay)$/.test(style.overflowX) ? left : 0;
          const dy = canY && /^(auto|scroll|overlay)$/.test(style.overflowY) ? top : 0;
          if (dx || dy) {
            const beforeX = el.scrollLeft, beforeY = el.scrollTop;
            el.scrollBy({ left:dx, top:dy, behavior:"instant" });
            if (dx) left -= clamp(el.scrollLeft-beforeX, Math.min(0,dx), Math.max(0,dx));
            if (dy) top -= clamp(el.scrollTop-beforeY, Math.min(0,dy), Math.max(0,dy));
          }
        }
        el = el.parentElement || el.getRootNode().host;
      }
      if (left || top) window.scrollBy({ left, top, behavior:"instant" });
    }

    function fire(now) {
      if (!direction().some(Boolean)) return;
      // Project the rendered ship's +X nose with the same camera as draw().
      // Banking rotates around that axis. Arrow input may already have
      // changed while the ship is still turning or reusing a painted pose.
      const [azimuth, elevation] = painted;
      const nx = Math.sin(azimuth);
      const ny = Math.cos(azimuth)*Math.sin(elevation);
      const length = Math.hypot(nx, ny);
      // A nose pointing straight at the viewer has no screen direction.
      const [vx, vy] = length > .001 ? [nx/length, ny/length] : direction();
      const offset = 8 + 80*.91*length*(asset.id === "probe" ? .323 : .5);
      const node = element("div", "pulse");
      root.insertBefore(node, ship);
      pulses.add({ node, vx, vy, offset, x:sx, y:sy, start:now, angle:Math.atan2(vy, vx) });
      count("shots");
      nextShot = now + PULSE_INTERVAL;
    }

    function movePulses(now) {
      if (firing && now >= nextShot) fire(now);
      for (const p of pulses) {
        const travel = p.offset + (now-p.start)*PULSE_SPEED/1000;
        const px = p.x + p.vx*travel, py = p.y + p.vy*travel;
        if (px < -50 || py < -50 || px > innerWidth+50 || py > innerHeight+50) {
          p.node.remove();
          pulses.delete(p);
          continue;
        }
        p.node.style.transform = "translate3d(" + px + "px," + py + "px,0) rotate(" + p.angle + "rad)";
      }
    }

    function tick() {
      raf = 0;
      if (!host.isConnected) return stop();
      const now = performance.now();
      const dt = (now-last)/1000;
      const [vx, vy] = direction();
      const steering = vx !== 0 || vy !== 0;
      const boosting = leftShift && steering;
      const velocity = SHIP_SPEED*speed*(trip ? .36 : boosting ? BOOST : 1);
      // A tap is a fine nudge. Holding a direction uses elapsed time, never OS repeat.
      if (keys.size) {
        const delay = arrowsOnly ? 4000/velocity : 85;
        const held = Math.max(0, now-Math.max(last, heldSince+delay))/1000;
        steer((arrowsOnly ? velocity : AIM_SPEED*speed)*held, held);
      }
      last = now;
      const locked = (arrowsOnly || !keys.size) && !grab?.moving && now >= mouseUntil;
      const aimX = arrowsOnly ? cursorX : x, aimY = arrowsOnly ? cursorY : y;
      aim.classList.toggle("locked", locked);
      aim.hidden = !!trip;
      label.hidden = !locked || !!trip || petAt !== null;
      place(aim, aimX, aimY);
      place(label, inset(aimX, innerWidth, 65), aimY < 68 ? aimY+52 : aimY-52);
      if (!locked || trip) {
        bracket.hidden = true;
        scanned = false;
      } else if (!scanned) {
        scan(aimX, aimY);
        scanned = true;
      }

      // The ship's heading and edge scrolling stay independent of the mouse.
      const tx = trip?.x ?? x, ty = trip?.y ?? y;
      const dx = arrowsOnly ? vx : tx-sx, dy = arrowsOnly ? vy : ty-sy;
      const distance = Math.hypot(dx, dy);
      const step = velocity*dt;
      const flying = arrowsOnly ? steering : distance > step;
      const fromX = sx, fromY = sy;
      if (flying && !arrowsOnly) {
        sx += dx*step/distance;
        sy += dy*step/distance;
      } else {
        sx = tx;
        sy = ty;
      }
      place(ship, sx, sy);
      const moved = Math.hypot(sx-fromX, sy-fromY);
      if (moved) {
        inFlight = true;
        count("distance", moved);
        count("seconds", moved/velocity);
        if (boosting) count("boost", moved/velocity);
        if (wingmen) count("formation", moved);
      }
      if (!flying && (arrowsOnly || locked) && inFlight) {
        inFlight = false;
        count("landings");
      }
      const trailing = showTrail(now, sx, sy, boosting, sx-fromX, sy-fromY);

      // Turn into the flight path and level out before touching down.
      const cruise = arrowsOnly ? Number(steering) : clamp((distance-step)/54, 0, 1);
      const heading = distance ? dx/distance : 0;
      const restYaw = asset.id === "probe" ? 0 : 1.06;
      const restTilt = asset.id === "probe" ? 0 : .32;
      const turn = cruise*Math.asin(.92*heading) + (1-cruise)*restYaw;
      const pitch = cruise*Math.atan2(.92*dy, .392*distance) + (1-cruise)*restTilt;
      const lean = clamp((turn-yaw)*.37+.17*heading*cruise, -.46, .46);
      const ease = 1-Math.exp(-dt*16/Math.max(.01, cruise));
      yaw += (turn-yaw)*ease;
      tilt += (pitch-tilt)*ease;
      bank += (lean*cruise-bank)*ease;
      if (!flying) {
        yaw = restYaw;
        tilt = restTilt;
        bank = 0;
      }
      const roll = petAt === null || reduced ? 1 : clamp((now-petAt)/780,0,1);
      const spin = roll < 1 ? Math.PI*2*roll*roll*(3-2*roll) : 0;
      const changed = !painted || Math.max(Math.abs(yaw-painted[0]), Math.abs(tilt-painted[1]), Math.abs(bank+spin-painted[2])) > .001;
      // Keep a deadline instead of rounding each interval to the nearest
      // display frame. Slow devices can skip poses without slowing the flight.
      if (changed && (now+.7 >= nextPaint || (!flying && roll === 1))) {
        const startPaint = performance.now();
        draw(yaw, tilt, bank+spin);
        painted = [yaw, tilt, bank+spin];
        cost += .08 * (Math.min(20, performance.now()-startPaint) - cost);
        if (cost > 9) rate = 20;
        else if (cost < 4) rate = 60;
        else if ((rate === 60 && cost > 5) || (rate === 20 && cost < 8)) rate = 30;
        const interval = 1000/rate;
        nextPaint = ((!flying && roll === 1) || now-nextPaint >= interval ? now : nextPaint) + interval;
      }
      movePulses(now);
      if (!flying && locked) rest();
      formation(sx-fromX, sy-fromY, dt, boosting);
      const busy = flying || (!locked && !grab?.moving) || trailing || pulses.size || roll < 1;
      if (!busy || now-lastSave >= 4000) save();
      if (busy) raf = requestAnimationFrame(tick);
    }

    function wake() {
      if (raf || signal.aborted) return;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
    function release() {
      endGrab();
      keys.clear();
      scrollRemainderX = scrollRemainderY = 0;
      leftShift = spaceCaptured = firing = false;
      mouseUntil = 0;
      scanned = false;
      wake();
    }
    function listen(event, fn) {
      window.addEventListener(event, fn, { capture: true, signal });
    }
    function trackCursor(e) {
      cursorX = clamp(e.clientX, 0, innerWidth-1);
      cursorY = clamp(e.clientY, 0, innerHeight-1);
    }
    function endGrab() {
      if (!grab) return;
      const {id, moving} = grab;
      grab = null;
      if (moving) {
        dropClick = id;
        if (ship.hasPointerCapture(id)) ship.releasePointerCapture(id);
        mouseUntil = 0;
        scanned = false;
        wake();
      }
    }
    function drag(e) {
      if (!grab.moving) {
        // Small tremors on a normal click must still reach the website.
        if (Math.hypot(cursorX-grab.startX, cursorY-grab.startY) < 4) return;
        grab.moving = true;
        if (e.type === "pointermove") ship.setPointerCapture(grab.id);
      }
      // Preserve the grab offset. Repositioning is not powered flight, so
      // don't add a trail, flight credit or edge scrolling during a drag.
      x = sx = inset(cursorX-grab.offsetX, innerWidth, EDGE);
      y = sy = inset(cursorY-grab.offsetY, innerHeight, EDGE);
      e.preventDefault();
      e.stopImmediatePropagation();
      wake();
    }
    listen("pointerdown", e => {
      if (e.pointerType !== "mouse") return;
      dropClick = null;
      if (!arrowsOnly) { manual(); wake(); return; }
      if (document.pointerLockElement) return;
      trackCursor(e);
      scanned = false;
      wake();
      if (e.button !== 0 || keys.size || e.altKey || e.ctrlKey || e.metaKey ||
          Math.hypot(cursorX-sx,cursorY-sy) > 26) return;
      grab = {id:e.pointerId, startX:cursorX, startY:cursorY,
        offsetX:cursorX-sx, offsetY:cursorY-sy, moving:false};
    });
    for (const type of ["dragstart","selectstart"]) {
      listen(type, e => { if (grab) e.preventDefault(); });
    }
    listen("pointermove", e => {
      if (e.pointerType !== "mouse" || document.pointerLockElement) return;
      trackCursor(e);
      if (arrowsOnly) {
        if (grab?.id === e.pointerId) {
          if (e.buttons & 1) drag(e);
          else endGrab();
        }
      } else {
        if (keys.size || (!trip && cursorX === x && cursorY === y)) return;
        manual();
        x = cursorX;
        y = cursorY;
      }
      mouseUntil = performance.now() + MOUSE_REST_MS;
      scanned = false;
      wake();
    });
    listen("pointerup", e => {
      if (!arrowsOnly) { wake(); return; }
      if (e.pointerId !== grab?.id) return;
      trackCursor(e);
      drag(e);
      endGrab();
    });
    listen("pointercancel", e => { if (e.pointerId === grab?.id) endGrab(); });
    listen("lostpointercapture", e => {
      if (e.pointerId === grab?.id && e.composedPath()[0] === ship) endGrab();
    });
    listen("keydown", e => {
      if (trip && arrows.includes(e.key) && !editing(e)) {
        x = sx;
        y = sy;
      }
      manual();
      if (e.isComposing || e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        return stop();
      }
      if (editing(e)) return;
      if (e.code === "ShiftLeft") {
        leftShift = true;
        return;
      }
      if (e.shiftKey && !leftShift) return;
      if (e.code === "Space") {
        // Leave Space to the site unless this press began during arrow flight.
        if (!spaceCaptured && (e.repeat || !keys.size || !direction().some(Boolean))) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!spaceCaptured) {
          spaceCaptured = firing = true;
          fire(performance.now());
          wake();
        }
        return;
      }
      if (!arrows.includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (grab || e.repeat || keys.has(e.key)) return;
      if (!arrowsOnly) mouseUntil = 0;
      if (!keys.size) heldSince = performance.now();
      keys.add(e.key);
      if (!arrowsOnly || keys.size === 1) steer(4);
      scanned = false;
      wake();
    });
    listen("keyup", e => {
      wake();
      if (e.code === "ShiftLeft") {
        leftShift = false;
        return;
      }
      if (e.code === "Space" && spaceCaptured) {
        spaceCaptured = firing = false;
      } else if (keys.delete(e.key)) {
        if (!keys.size) {
          scrollRemainderX = scrollRemainderY = 0;
          firing = false;
        }
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    });
    listen("blur", e => { if (e.target === window) release(); });
    listen("focusin", e => { if (editing(e)) release(); });
    listen("click", e => {
      if (dropClick !== null && e.pointerId === dropClick && e.detail) {
        dropClick = null;
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      // Keep the original page click intact. Only respond on empty ground
      // when Probe is already parked, never while tracking or on controls.
      if (arrowsOnly || asset.id !== "probe" || trip || keys.size || e.button || !e.detail ||
          e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || editing(e) ||
          !e.target.matches?.("body,html,main,section,article,div") ||
          e.target.closest("a,button,label,summary,[role],[tabindex],[onclick]") ||
          Math.hypot(e.clientX-sx,e.clientY-sy) > 22 || sx !== x || sy !== y ||
          performance.now() < mouseUntil) return;
      manual();
      petAt = performance.now();
      count("pets");
      bubble.dataset.mood = "happy";
      say(pick(["Aww, captain! ♥", "Happy little servos!", "One more spin?", "Beep boop ♥"]));
      petTimer = setTimeout(() => { petAt = null; bubble.hidden = true; wake(); }, 1650);
      wake();
    });
    listen("visibilitychange", () => { manual(); save(); last = performance.now(); release(); });
    listen("resize", () => {
      cursorX = clamp(cursorX, 0, innerWidth-1);
      cursorY = clamp(cursorY, 0, innerHeight-1);
      manual(); steer(0); scanned = false; wake();
    });
    listen("scroll", () => { manual(); scanned = false; wake(); });
    listen("pagehide", stop);
    signal.addEventListener("abort", () => {
      endGrab();
      save();
      clearTimeout(medalTimer);
      clearTimeout(petTimer);
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      host.remove();
    });
    tick();
    return controller.ship;
  }
  return { start, stop, active: () => session?.ship || null, configure: prefs => session?.configure?.(prefs) };
})();
