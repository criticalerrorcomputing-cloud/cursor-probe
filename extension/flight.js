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

  // Sample actual flight positions so the blue ribbons curve through turns.
  // The small transparent canvas follows the trail, regardless of page size.
  function createTrail(canvas) {
    const lifetime = 340, radius = 170;
    const samples = [];
    canvas.hidden = true;
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = canvas.height = Math.round(radius*2*scale);
    canvas.style.width = canvas.style.height = radius*2 + "px";
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    return (now, x, y, boosting, dx, dy) => {
      while (samples.length && now-samples[0].time >= lifetime) samples.shift();
      if (boosting) {
        const length = Math.hypot(dx, dy);
        samples.push({ x, y, nx: -dy/length, ny: dx/length, time: now });
      }
      const head = samples.at(-1);
      canvas.hidden = !head;
      if (!head) return false;
      const left = head.x-radius, top = head.y-radius;
      canvas.style.transform = "translate3d(" + left + "px," + top + "px,0)";
      ctx.clearRect(0, 0, radius*2, radius*2);
      const fade = 1-(now-head.time)/lifetime;
      const glow = ctx.createRadialGradient(radius, radius, 0, radius, radius, 34);
      glow.addColorStop(0, "#c7ffff");
      glow.addColorStop(.42, "#10acffbb");
      glow.addColorStop(1, "#194dff00");
      ctx.globalAlpha = fade;
      ctx.fillStyle = glow;
      ctx.fillRect(radius-34, radius-34, 68, 68);
      for (const offset of [-10, 0, 10]) {
        const life = offset === 0 ? lifetime : lifetime*.77;
        for (let i = 1; i < samples.length; i++) {
          const a = samples[i-1], b = samples[i];
          const energy = 1-(now-b.time)/life;
          if (energy <= 0 || b.time-a.time > 65) continue;
          ctx.beginPath();
          ctx.moveTo(a.x-left + offset*a.nx, a.y-top + offset*a.ny);
          ctx.lineTo(b.x-left + offset*b.nx, b.y-top + offset*b.ny);
          ctx.globalAlpha = .26*energy;
          ctx.strokeStyle = "#134bff";
          ctx.lineWidth = 14*energy;
          ctx.stroke();
          ctx.globalAlpha = .92*energy;
          ctx.strokeStyle = "#009eff";
          ctx.lineWidth = 5*energy;
          ctx.stroke();
          ctx.strokeStyle = "#bafaff";
          ctx.lineWidth = (offset ? 1.5 : 2.5)*energy;
          ctx.stroke();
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

  async function start(asset) {
    stop();
    const controller = new AbortController();
    const { signal } = controller;
    session = controller;
    session.ship = asset.id;
    const host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;overflow:hidden!important";
    const root = host.attachShadow({ mode: "open" });
    const css = new CSSStyleSheet();
    css.replaceSync(`
      * { position:absolute; top:0; left:0; pointer-events:none; user-select:none }
      .ship { width:80px; height:80px; margin:-40px; filter:drop-shadow(0 3px 4px #04001299) }
      .pulse { width:39px; height:5px; margin:-2.5px -39px; transform-origin:right center;
        border-radius:100%; background:linear-gradient(90deg,transparent,#ff197c 35%,#fff7ef 88%);
        filter:drop-shadow(0 0 2px #ff0b87) drop-shadow(0 0 5px #ff0070) }
      .pulse::after { content:""; position:absolute; right:-2px; top:-1px; width:12px; height:7px;
        border-radius:50%; background:white; box-shadow:0 0 4px 2px #ff5cae }
      .aim { width:32px; height:32px; margin:-16px; background:url("${cecReticles[0]}") }
      .aim.locked { background-image:url("${cecReticles[1]}") }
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
    const ship = element("canvas", "ship");
    const aim = element("div", "aim");
    const label = element("div", "label");
    label.textContent = "Target Locked";
    ship.width = ship.height = 216;
    let draw;
    try {
      draw = await createShip(ship, asset);
    } catch (error) {
      if (!signal.aborted) stop();
      throw error;
    }
    if (signal.aborted) return null;
    document.documentElement.append(host);
    const keys = new Set();
    let leftShift = false, spaceCaptured = false, firing = false, nextShot = 0;
    let x = innerWidth/2, y = innerHeight/2, mouseUntil = 0;
    let scrollRemainderX = 0, scrollRemainderY = 0;
    let sx = Math.max(40, x-235), sy = Math.min(innerHeight-40, y+115);
    let yaw = .6, tilt = -.2, bank = 0;
    let last = performance.now(), heldSince = last, raf = 0;
    let painted = null, nextPaint = 0, cost = 0, rate = 60, scanned = false;

    function place(node, px, py) {
      node.style.transform = "translate3d(" + px + "px," + py + "px,0)";
    }

    // Mark the control under the hotspot without focusing or modifying it.
    function scan() {
      bracket.hidden = true;
      const hit = document.elementFromPoint(x, y)?.closest(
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
      // A tap is a fine nudge. Holding a direction uses elapsed time, never OS repeat.
      if (keys.size) {
        const held = Math.max(0, now-Math.max(last, heldSince+85))/1000;
        steer(AIM_SPEED*held, held);
      }
      last = now;
      const locked = keys.size === 0 && now >= mouseUntil;
      aim.classList.toggle("locked", locked);
      label.hidden = !locked;
      place(aim, x, y);
      place(label, inset(x, innerWidth, 65), y < 68 ? y+52 : y-52);
      if (!locked) {
        bracket.hidden = true;
        scanned = false;
      } else if (!scanned) {
        scan();
        scanned = true;
      }

      // The canvas and reticle share one center, even at a viewport edge.
      const dx = x-sx, dy = y-sy, distance = Math.hypot(dx, dy);
      const boosting = leftShift && keys.size > 0 && direction().some(Boolean);
      const step = SHIP_SPEED*dt*(boosting ? BOOST : 1);
      const flying = distance > step;
      if (flying) {
        sx += dx*step/distance;
        sy += dy*step/distance;
      } else {
        sx = x;
        sy = y;
      }
      place(ship, sx, sy);
      const trailing = showTrail(now, sx, sy, boosting && distance > 0 && step > 0, dx, dy);

      // Turn into the flight path and level out before touching down.
      const cruise = clamp((distance-step)/54, 0, 1);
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
      const changed = !painted || Math.max(Math.abs(yaw-painted[0]), Math.abs(tilt-painted[1]), Math.abs(bank-painted[2])) > .001;
      // Keep a deadline instead of rounding each interval to the nearest
      // display frame. Slow devices can skip poses without slowing the flight.
      if (changed && (now+.7 >= nextPaint || !flying)) {
        const startPaint = performance.now();
        draw(yaw, tilt, bank);
        painted = [yaw, tilt, bank];
        cost += .08 * (Math.min(20, performance.now()-startPaint) - cost);
        if (cost > 9) rate = 20;
        else if (cost < 4) rate = 60;
        else if ((rate === 60 && cost > 5) || (rate === 20 && cost < 8)) rate = 30;
        const interval = 1000/rate;
        nextPaint = (!flying || now-nextPaint >= interval ? now : nextPaint) + interval;
      }
      movePulses(now);
      if (flying || !locked || trailing || pulses.size) raf = requestAnimationFrame(tick);
    }

    function wake() {
      if (raf || signal.aborted) return;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
    function release() {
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
    // Only the latest pointer position matters. Arrow steering takes priority
    // while held. Leave the system pointer and all native mouse actions alone.
    listen("pointermove", e => {
      if (e.pointerType !== "mouse" || keys.size || document.pointerLockElement) return;
      if (e.clientX === x && e.clientY === y) return;
      x = clamp(e.clientX, 0, innerWidth-1);
      y = clamp(e.clientY, 0, innerHeight-1);
      mouseUntil = performance.now() + MOUSE_REST_MS;
      scanned = false;
      wake();
    });
    listen("keydown", e => {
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
      if (e.repeat || keys.has(e.key)) return;
      mouseUntil = 0;
      if (!keys.size) heldSince = performance.now();
      keys.add(e.key);
      steer(4);
      scanned = false;
      wake();
    });
    listen("keyup", e => {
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
      wake();
    });
    listen("blur", e => { if (e.target === window) release(); });
    listen("focusin", e => { if (editing(e)) release(); });
    listen("visibilitychange", () => { last = performance.now(); release(); });
    listen("resize", () => { steer(0); scanned = false; wake(); });
    listen("scroll", () => { scanned = false; wake(); });
    listen("pagehide", stop);
    signal.addEventListener("abort", () => {
      cancelAnimationFrame(raf);
      host.remove();
    });
    tick();
    return asset.id;
  }
  return { start, stop, active: () => session?.ship || null };
})();
