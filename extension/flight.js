// Runs in the extension's isolated world or in the standalone hangar.
globalThis.cursorProbe = (() => {
  const SHIP_SPEED = 210; // CSS pixels per second, including diagonals
  const BOOST = 2;
  const PULSE_SPEED = 1100;
  const PULSE_INTERVAL = 165;
  const AIM_SPEED = 480;
  const NUDGE = 4;
  const TURN_RATE = Math.PI*5; // a right angle in 100 ms
  const EDGE = 10;
  const SCROLL_SPEED = 480;
  const MOUSE_REST_MS = 140;
  const arrows = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
  const clamp = (v, min, max) => Math.max(min, Math.min(v, max));
  const inset = (v, size, pad) => size <= pad*2 ? size/2 : clamp(v, pad, size-pad);
  const editing = e => e.composedPath().some(el => el.isContentEditable ||
    el.matches?.('input,textarea,select,[role="textbox"],[role="combobox"],[role="slider"],[role="spinbutton"],[role="listbox"],[role="menu"],[role="grid"]'));

  // Chrome reports "auto" over both empty space and selectable text. Only
  // yield to an I-beam inside a glyph run, not the entire paragraph box.
  function textAt(el, x, y) {
    if (el.isContentEditable) return true;
    if (!el.firstChild || getComputedStyle(el).userSelect === "none") return false;
    const hit = document.caretPositionFromPoint?.(x, y);
    const node = hit?.offsetNode;
    if (node?.nodeType !== Node.TEXT_NODE || !el.contains(node)) return false;
    const range = document.createRange();
    range.setStart(node, Math.max(0, hit.offset-1));
    range.setEnd(node, Math.min(node.length, hit.offset+1));
    return [...range.getClientRects()].some(r => x >= r.left && x < r.right && y >= r.top && y < r.bottom);
  }

  // Hide only the cursor under the sight. Never cover the page with a
  // hit-test layer or change which element receives a click or drag.
  function mouseSight(signal) {
    let masked;
    function restore() {
      if (!masked) return;
      const {el, value, priority, hadStyle, applied} = masked;
      if (el.style.cursor === applied && el.style.getPropertyPriority("cursor") === "important") {
        // Let Chrome synchronize the lazily serialized attribute first.
        if (!hadStyle && el.style.length === 1 && el.hasAttribute("style")) el.removeAttribute("style");
        else el.style.setProperty("cursor", value, priority);
      }
      masked = null;
    }
    signal.addEventListener("abort", restore);
    return (el, x, y, atMouse, applied = "none") => {
      if (masked && (masked.el !== el || masked.applied !== applied || el.style.cursor !== applied)) restore();
      if (!el?.style) return false;
      const cursor = masked?.cursor ?? getComputedStyle(el).cursor.split(",").at(-1).trim();
      if (applied === "none" && atMouse && (["pointer","grab","grabbing","text","vertical-text"].includes(cursor) ||
          (cursor === "auto" && (el.closest("a[href],area[href]") || textAt(el,x,y))))) {
        restore();
        return true;
      }
      if (!masked) {
        masked = {el, cursor, applied, value:el.style.cursor, priority:el.style.getPropertyPriority("cursor"),
          hadStyle:el.hasAttribute("style")};
        el.style.setProperty("cursor", applied, "important");
      }
      return applied !== "none";
    };
  }

  // Nozzle centers in the centered mesh coordinates (forward, up, side).
  // Each row describes a symmetrical pair, or a single centerline port.
  function enginePorts(id, custom) {
    const fighter = [[-.49,.025,.072],[-.36,-.08,.11]];
    const layouts = {
      probe:[[-.324,-.08,.078]],
      fighter, "red-leader":fighter,
      corvette:[[-.495,.022,.134],[-.47,-.09,.134]],
      frigate:[[-.495,.043,.07],[-.49,-.025,.07],[-.49,-.09,.07],[-.405,-.018,0]],
      destroyer:[[-.49,-.03,0],[-.416,-.067,.126]],
      cruiser:[[-.488,.025,.07],[-.464,-.038,.07],[-.46,-.012,0]],
      battlecruiser:[[-.485,.038,.032],[-.47,.025,.11]],
      battleship:[[-.49,.023,.086],[-.48,-.041,.086],[-.43,-.098,.08]],
      dreadnaught:[[-.47,.103,.052],[-.46,.06,.064],[-.425,.046,0],[-.48,-.042,.052]],
      titan:[[-.49,0,.12]]
    };
    return (custom || layouts[id]).flatMap(([x,y,z]) => (z ? [-z,z] : [0]).map(side => ({point:[x,y,side]})));
  }

  // Measure the wake along the actual path so changing cruise speed or
  // display refresh rate doesn't change its length. Fade it on touchdown.
  function createTrail(canvas, ports, size = 1, skin) {
    const dragon = skin === "dragon", alien = skin === "alien";
    const effects = (dragon || alien) && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    const length = 116*size, radius = Math.ceil(length*2+48*size);
    const samples = [];
    canvas.hidden = true;
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = canvas.height = Math.round(radius*2*scale);
    canvas.style.width = canvas.style.height = radius*2 + "px";
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.lineCap = "round";
    const width = Math.min(1, Math.sqrt(2/ports.length))*Math.sqrt(size);
    const hull = 80*.91*size;
    const project = (x,y) => ports.map(p => [x+p.x*hull, y+p.y*hull]);
    let distance = 0, head, gold = false;
    return (now, x, y, boosting, dx, dy) => {
      const travel = Math.hypot(dx,dy);
      if (head && (now-head.time >= 220 || Math.hypot(x-dx-head.x,y-dy-head.y) > 1)) {
        head = null;
        samples.length = 0;
      }
      if (travel) {
        gold = boosting;
        if (!head) samples.push({points:project(x-dx,y-dy), distance});
        distance += travel;
        head = {x,y,points:project(x,y),distance,time:now};
        // Bound the number of segments even on high-refresh displays.
        if (distance-samples.at(-1).distance >= 3) samples.push(head);
        while (samples.length > 1 && distance-samples[1].distance > length*2) samples.shift();
      } else if (head) {
        // The visible ports keep moving while the ship levels out.
        head.points = project(x,y);
      }
      canvas.hidden = !head;
      if (!head) return false;
      const left = head.x-radius, top = head.y-radius;
      canvas.style.transform = "translate3d(" + left + "px," + top + "px,0)";
      ctx.clearRect(0, 0, radius*2, radius*2);
      const fade = 1-(now-head.time)/220;
      const heat = effects && alien ? 1+.21*Math.sin(now/290) : 1;
      const r = 14*width*heat;
      const rim = gold ? "#ff8200" : dragon ? "#ff3300" : alien ? "#00cb65" : "#134bff";
      const jet = gold ? "#ffca0b" : dragon ? "#ff7415" : alien ? "#42ff91" : "#009eff";
      const core = gold || dragon ? "#fff8ad" : alien ? "#dcffe3" : "#bafaff";
      for (const [px,py] of head.points) {
        const u = px-left, v = py-top;
        const glow = ctx.createRadialGradient(u,v,0,u,v,r);
        glow.addColorStop(0, core);
        glow.addColorStop(.42, jet+"bb");
        glow.addColorStop(1, rim+"00");
        ctx.globalAlpha = fade;
        ctx.fillStyle = glow;
        ctx.fillRect(u-r,v-r,2*r,2*r);
      }
      // Batch all the nozzles into one path per segment.
      const span = length*(gold ? 2 : 1);
      let b = head;
      for (let i = samples.length-1; i >= 0; i--) {
        const a = samples[i];
        if (a === b) continue;
        const energy = 1-(distance-b.distance)/span;
        if (energy <= 0) break;
        const fraction = Math.min(1, energy*span/(b.distance-a.distance));
        ctx.beginPath();
        for (let j=0; j<ports.length; j++) {
          const [u,v] = b.points[j], [ax,ay] = a.points[j];
          ctx.moveTo(u-left,v-top);
          ctx.lineTo(u-left+(ax-u)*fraction, v-top+(ay-v)*fraction);
        }
        ctx.globalAlpha = .23*energy*fade;
        ctx.strokeStyle = rim;
        ctx.lineWidth = 12*width*energy*heat;
        ctx.stroke();
        ctx.globalAlpha = .91*energy*fade;
        ctx.strokeStyle = jet;
        ctx.lineWidth = 4*width*energy;
        ctx.stroke();
        ctx.strokeStyle = core;
        ctx.lineWidth = 1.8*width*energy;
        ctx.stroke();
        // Anchor each particle to a past nozzle position so it drifts after a turn.
        if (effects && b.time && Math.floor(b.distance/11) !== Math.floor(a.distance/11)) {
          const seed = Math.floor(b.distance/11), age = (now-b.time)/1000;
          const [px,py] = b.points[seed%ports.length];
          const x = px-left + size*Math.sin(seed*43)*age*52;
          const y = py-top + size*age*(dragon ? -63 : 38+age*65);
          const radius = size*(dragon ? 1.7 : 2.7)*Math.sqrt(energy);
          ctx.globalAlpha = fade*energy;
          ctx.fillStyle = dragon ? (seed%2 ? "#ffb91b" : "#ff561a") : "#39f590";
          ctx.beginPath();
          ctx.ellipse(x,y,radius,radius*(dragon ? .7 : 1.5),0,0,Math.PI*2);
          ctx.fill();
          ctx.fillStyle = core;
          ctx.fillRect(x-radius*.5,y-radius*.8,radius*.8,radius*.8);
        }
        b = a;
      }
      return true;
    };
  }
  // Remember the bar's position as a fraction of the space it can travel.
  // Transient cards grow away from the bar without changing its anchor.
  let previewPosition;
  function positionHud(hud, meter, cards, saved, storage) {
    const pad = 15;
    let pos = saved || {x:0, y:1}, left, top, width, height, rangeX, rangeY, pinned;
    let cardWidth = 0, cardHeight = 0;
    function measureCards() {
      cardWidth = cards.offsetWidth;
      cardHeight = cards.offsetHeight;
      layout();
    }
    function layout() {
      left = Math.round(pos.x*rangeX) + pad;
      top = Math.round(pos.y*rangeY) + pad;
      hud.style.transform = "translate3d("+left+"px,"+top+"px,0)";
      if (pinned) return;
      const below = top < cardHeight+pad+8 && top < innerHeight/2;
      cards.classList.toggle("below", below);
      cards.style.left = Math.min(0,rangeX+width-left+pad-cardWidth)+"px";
    }
    function resize() {
      width = meter.offsetWidth;
      height = meter.offsetHeight;
      rangeX = Math.max(0,hud.parentNode.host.clientWidth-2*pad-width);
      rangeY = Math.max(0,hud.parentNode.host.clientHeight-2*pad-height);
      measureCards();
    }
    function hit(x, y) {
      if (x >= left && x < left+width && y >= top && y < top+height) return meter;
      if (!cardHeight) return;
      for (const card of cards.children) {
        if (card.hidden) continue;
        const r = card.getBoundingClientRect();
        if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) return card;
      }
    }
    return {
      resize, measureCards, hit,
      get left() { return left; },
      get top() { return top; },
      sync(value) {
        if (!hud.classList.contains("moving") && Number.isFinite(value?.x) && Number.isFinite(value.y)) {
          pos = value;
          layout();
        }
      },
      move(x, y, target) {
        if (!hud.classList.contains("moving")) {
          hud.classList.add("moving");
          // Keep the grabbed card under the pointer even when crossing the screen midpoint.
          if (target !== meter) {
            const r = cards.getBoundingClientRect();
            pinned = {x: left-r.left, y: top-r.top,
              right:r.right-left-width, bottom:r.bottom-top-height};
          }
        }
        const ratio = (n, size, before = 0, after = 0) => size ?
          clamp(n-pad, Math.min(size,Math.max(0,before)), size-Math.max(0,after))/size : 0;
        pos = {x:ratio(x,rangeX,pinned?.x,pinned?.right), y:ratio(y,rangeY,pinned?.y,pinned?.bottom)};
        layout();
      },
      drop() {
        pinned = null;
        hud.classList.remove("moving");
        layout();
        if (storage) storage.local.set({hudPosition:pos}).catch(() => {});
        else previewPosition = pos;
      }
    };
  }

  function createFlightHud(root, initial, signal, reduced, saved, storage) {
    const hud = document.createElement("div");
    hud.className = "flight-hud";
    const add = (parent, tag, name) => {
      const node = document.createElement(tag);
      node.className = name;
      parent.append(node);
      return node;
    };
    const cards = add(hud, "div", "notifications");
    const medal = add(cards, "div", "medal");
    const panel = add(cards, "div", "unlock");
    const badge = add(panel, "div", "badge");
    const portrait = add(badge, "img", "portrait");
    const copy = add(panel, "div", "award");
    const headline = add(copy, "div", "headline");
    const hull = add(copy, "strong", "hull");
    add(copy, "div", "subtitle").textContent = "Ship unlocked";
    const meter = add(hud, "div", "level-bar");
    const grip = add(meter, "div", "grip");
    grip.title = "Drag anywhere on the level bar or unlock card to move it";
    const row = add(meter, "div", "rank");
    const level = add(row, "b", "level");
    const nextShip = add(row, "span", "next-ship");
    const percent = add(row, "b", "percent");
    const fill = add(add(meter, "div", "track"), "div", "fill");
    const startGame = add(meter, "button", "start-game");
    startGame.type = "button";
    startGame.textContent = "Start Game";
    startGame.title = "Critical Error Invasion · Play on this page";
    medal.hidden = panel.hidden = true;
    root.append(hud);
    const position = positionHud(hud, meter, cards, saved, storage);

    let flown = initial.distance || 0, rank = pilotRank(initial);
    let announcedLevel = rank.level;
    const earned = new Set(flightBook.badges.filter(([, , key, goal]) =>
      (initial[key] || 0) >= goal).map(([name]) => name));
    let next = pilotRanks[rank.level], lastStep = -1, medalTimer, unlockTimer;
    function paint() {
      const progress = next ? (flown-rank.distance)/(next.distance-rank.distance) : 1;
      const step = Math.floor(progress*1000);
      if (step === lastStep) return;
      if (lastStep < 0) {
        level.textContent = "LV " + rank.level;
        nextShip.textContent = next ? fleet[next.id] : "Fleet complete";
        meter.classList.toggle("max", !next);
      }
      if (Math.floor(lastStep/10) !== Math.floor(step/10)) {
        percent.textContent = next ? Math.floor(step/10)+"%" : "MAX";
      }
      fill.style.transform = "scaleX(" + step/1000 + ")";
      lastStep = step;
    }
    paint();
    position.resize();

    function advance(amount) {
      flown += amount;
      const crossed = next && flown >= next.distance;
      if (crossed) {
        rank = pilotRank({distance:flown});
        next = pilotRanks[rank.level];
        lastStep = -1;
        if (!panel.hidden) {
          clearTimeout(unlockTimer);
          panel.hidden = true;
          position.measureCards();
        }
      }
      paint();
      return crossed;
    }
    function celebrate(earned) {
      headline.textContent = "Level up  ·  LV " + earned.level;
      hull.textContent = fleet[earned.id];
      portrait.src = unlockArt[earned.id];
      panel.hidden = false;
      if (!reduced) {
        // One short burst, owned by the card. No animation loop at rest.
        for (let i = 0; i < 22; i++) {
          const spark = add(badge, "i", "spark");
          const angle = i*2.4, radius = 52 + i%5*10;
          const x = Math.round(radius*Math.cos(angle)), y = Math.round(radius*Math.sin(angle));
          const transform = "translate("+x+"px,"+y+"px) rotate("+i*73+"deg)";
          spark.animate([
            {opacity:0, transform:"scale(.25)"},
            {opacity:1, offset:.18},
            {opacity:0, transform}
          ], {duration:800+i%4*120, delay:130+i%3*55, easing:"ease-out"}).onfinish = () => spark.remove();
        }
      }
      clearTimeout(unlockTimer);
      unlockTimer = setTimeout(() => { panel.hidden = true; position.measureCards(); }, 4800);
    }
    signal.addEventListener("abort", () => {
      clearTimeout(medalTimer);
      clearTimeout(unlockTimer);
    });
    return {
      advance, position, grip, startGame,
      sync(distance) {
        if (distance > flown) advance(distance-flown);
      },
      announce({unlocked, levelUp}) {
        // A late reply from a previous save must not roll back the HUD.
        if (levelUp && levelUp.level === rank.level && levelUp.level > announcedLevel) {
          announcedLevel = levelUp.level;
          celebrate(levelUp);
        }
        unlocked = unlocked.filter(name => !earned.has(name));
        for (const name of unlocked) earned.add(name);
        if (unlocked.length) {
          medal.textContent = "★ " + unlocked.join(" · ");
          medal.hidden = false;
          clearTimeout(medalTimer);
          medalTimer = setTimeout(() => { medal.hidden = true; position.measureCards(); }, 2600);
        }
        if (levelUp || unlocked.length) position.measureCards();
      }
    };
  }
  let session;
  function stop() {
    const previous = session;
    session = null;
    previous?.abort();
    return previous?.saved;
  }

  async function start(asset, options = {}) {
    stop();
    const controller = new AbortController();
    const { signal } = controller;
    session = controller;
    session.ship = asset.skin || asset.id;
    const host = document.createElement("div");
    host.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;overflow:hidden!important";
    const root = host.attachShadow({ mode: "open" });
    const css = new CSSStyleSheet();
    css.replaceSync(`
      * { position:absolute; top:0; left:0; pointer-events:none; user-select:none }
      .ship { width:80px; height:80px; margin:-40px; filter:drop-shadow(0 3px 4px #04001299) }
      .wing { width:42px; height:42px; margin:-21px; filter:drop-shadow(0 1px 3px #60baffaa) }
      .wing.gold { filter:drop-shadow(0 1px 4px #ffb327bb) }
      @media (prefers-reduced-motion:no-preference) {
        .ship.alien:not(.asleep) { animation:bio 2.8s ease-in-out infinite alternate }
      }
      @keyframes bio {
        from { filter:drop-shadow(0 1px 2px #16f79740) }
        to { filter:drop-shadow(0 1px 5px #4affb6a0) brightness(1.13) }
      }
      .ship.asleep, .wing.asleep { filter:brightness(.52) saturate(.6) drop-shadow(0 2px 3px #100a26aa) }
      .flight-hud { color:#f8f6ff;
        font:500 12px/1.2 "Segoe UI",sans-serif; letter-spacing:normal; text-align:left;
        direction:ltr; writing-mode:horizontal-tb; z-index:1 }
      .flight-hud * { position:static; box-sizing:border-box }
      .flight-hud .notifications { position:absolute; top:auto; bottom:calc(100% + 8px); width:max-content;
        display:flex; flex-direction:column; align-items:flex-start; gap:8px }
      .notifications.below { top:calc(100% + 8px); bottom:auto; flex-direction:column-reverse }
      .flight-hud [hidden] { display:none }
      .level-bar,.unlock { background:linear-gradient(115deg,#231e3af7,#0c1024f7);
        border:1px solid #7663a2; border-radius:10px; box-shadow:0 3px 14px #03041948,inset 0 1px #ffffff12 }
      .level-bar { width:min(302px,calc(100vw - 30px)); padding:7px 108px 8px 31px }
      .flight-hud .start-game { position:absolute; inset:5px 5px 5px auto; pointer-events:auto;
        width:94px; padding:0; border-radius:7px; border:1px solid #ff8dc2; cursor:pointer;
        background:linear-gradient(#ff429d,#b80061); box-shadow:inset 0 1px #ffffff63,0 1px 7px #f6269166;
        text-shadow:0 1px 2px #750035; color:white; font:700 12px/1 "Segoe UI",sans-serif }
      .start-game::before { content:""; display:inline-block; margin-right:6px; width:8px; height:9px;
        background:white; clip-path:polygon(0 0,100% 50%,0 100%) }
      .start-game:hover,.start-game:focus-visible { filter:brightness(1.2); outline:1px solid white }
      .start-game:active { transform:translateY(1px) }
      @media(max-width:289px) { .next-ship { display:none } .rank { justify-content:space-between } }
      .flight-hud .grip { position:absolute; inset:0 auto 0 0; width:23px; border-radius:10px 0 0 10px;
        background:linear-gradient(135deg,#394569,#222844); border-right:1px solid #786fa666;
        pointer-events:auto; cursor:grab; display:grid; place-items:center }
      .grip::before { content:""; width:12px; height:18px;
        background:radial-gradient(circle,#9defff 1.35px,transparent 1.65px) 0 0/6px 6px }
      .grip:hover,.moving .grip { background:#175874 }
      .moving .grip { cursor:grabbing }
      .moving .level-bar { border-color:#80eaff; box-shadow:0 0 14px #6abfff66 }
      .rank { display:flex; align-items:center; gap:7px; font-size:11px; white-space:nowrap }
      .level,.percent,.headline { font:700 12px/15px Consolas,monospace; color:#ffda82 }
      .level::before { content:""; display:inline-block; margin-right:6px; width:10px; height:10px;
        background:currentColor; clip-path:polygon(0 30%,50% 0,100% 30%,100% 51%,50% 22%,0 51%,
        0 76%,50% 46%,100% 76%,100% 100%,50% 70%,0 100%) }
      .next-ship { margin-left:auto; overflow:hidden; text-overflow:ellipsis; color:#e1dcfb }
      .percent { color:#85efff; font-size:11px }
      .track { margin-top:5px; overflow:hidden; height:4px; border-radius:3px; background:#453e60 }
      .fill { height:100%; background:linear-gradient(90deg,#aa80ff,#60eaff); transform-origin:left; border-radius:3px }
      .max .percent { color:#ffda82 }
      .max .fill { background:linear-gradient(90deg,#e49433,#ffe791) }
      .unlock { display:flex; gap:13px; align-items:center; width:min(245px,calc(100vw - 30px));
        padding:12px 14px; border-color:#f9c371; background:radial-gradient(circle at 15% 40%,#57406c,#201b38 40%,#111025);
        box-shadow:0 0 15px #ffb23c40,0 5px 18px #07062066 }
      .flight-hud .badge { position:relative; width:59px; height:59px; border-radius:50%; flex-shrink:0;
        background:radial-gradient(#d5976566,#160f31aa); border:1px solid #ffd78599;
        outline:1px dashed #ffd08866; outline-offset:3px }
      .flight-hud .portrait { position:absolute; width:78px; height:78px; top:50%; left:50%;
        transform:translate(-50%,-50%); filter:drop-shadow(0 3px 3px #130b23) }
      .headline { font-size:11px; text-transform:uppercase; letter-spacing:1.1px }
      .hull { display:block; margin:2px 0 3px; font-size:18px; font-weight:700 }
      .subtitle { color:#94edff; font-size:12px }
      .flight-hud .spark { position:absolute; left:50%; top:50%; opacity:0; width:3px; height:9px;
        border-radius:3px; background:#ffda82; box-shadow:0 0 5px currentColor }
      .spark:nth-child(3n) { background:#77eaff }
      .spark:nth-child(3n+1) { background:#ff71ac }
      @media (prefers-reduced-motion:no-preference) {
        .unlock { animation:reveal .36s ease-out,fade-out .35s 4.45s both }
        .unlock .badge { animation:emerge .55s cubic-bezier(.2,.8,.4,1.45) }
        .notifications:has(.unlock:not([hidden])) + .level-bar { animation:shine .9s ease-out }
      }
      @keyframes reveal { from { transform:translateY(12px); opacity:0 } }
      @keyframes emerge { from { transform:scale(.4) rotate(-26deg) } }
      @keyframes fade-out { from { opacity:1 } to { opacity:0 } }
      @keyframes shine { 35% { box-shadow:0 0 20px #ffb6329e; border-color:#ffd37a } }
      .medal { color:#ffe6a7; max-width:calc(100vw - 30px);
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
    const ports = enginePorts(asset.id, asset.ports);
    const showTrail = createTrail(element("canvas", "boost"), ports, 1, asset.skin);
    const pulses = new Set();
    const wings = [-1, 1].map(side => {
      const node = element("canvas", "wing");
      node.hidden = true;
      node.width = node.height = 112;
      return {node, side, ctx:node.getContext("2d")};
    });
    const ship = element("canvas", "ship");
    if (asset.skin === "alien") ship.classList.add("alien");
    const aim = element("div", "aim");
    const label = element("div", "label");
    const bubble = element("div", "bubble");
    bubble.hidden = true;
    label.textContent = "Target Locked";
    ship.width = ship.height = 216;
    // Both Probe antenna tips need room when banked into a turn.
    if (asset.id === "probe") {
      ship.width = ship.height = 280;
      ship.style.cssText = "width:104px;height:104px;margin:-52px";
    }
    const storage = flightBook.extensionId ? chrome.storage : null;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let speed = 1, explore = !reduced, wingmen = false;
    let draw;
    try {
      draw = await createShip(ship, asset, ports);
      if (storage) options = await storage.local.get({ speed, explore, wingmen, arrowsOnly:false, totals:{}, hudPosition:null });
    } catch (error) {
      if (!signal.aborted) stop();
      throw error;
    }
    if (signal.aborted) return null;
    document.documentElement.append(host);
    const hud = createFlightHud(root, options.totals || flightBook.totals, signal, reduced,
      storage ? options.hudPosition : previewPosition, storage);
    const keys = new Set();
    let arrowsOnly = options.arrowsOnly === true;
    let leftShift = false, spaceCaptured = false, firing = false, nextShot = 0;
    let x = innerWidth/2, y = innerHeight/2, mouseUntil = 0;
    // x/y steer the ship. In Explore the sight has its own mouse position.
    let cursorX = x, cursorY = y, grab = null, dropClick = null;
    const sight = mouseSight(signal);
    let playing = false;
    let hovered = [...document.querySelectorAll(":hover")].at(-1);
    let cursorDirty = true, nativeCursor = false, wasAtMouse, wandering;
    let scrollRemainderX = 0, scrollRemainderY = 0;
    let sx = arrowsOnly ? x : Math.max(40, x-235);
    let sy = arrowsOnly ? y : Math.min(innerHeight-40, y+115);
    const isProbe = asset.id === "probe";
    const restYaw = isProbe ? 0 : 1.06, restTilt = isProbe ? 0 : .54;
    let yaw = restYaw, tilt = restTilt, bank = 0;
    let last = performance.now(), heldSince = last, raf = 0;
    let bearing = null, pressTravel = 0;
    let painted = null, nextPaint = 0, cost = 0, rate = 60, scanned = false;
    let delta = {}, lastSave = last, inFlight = false;
    function count(key, amount = 1) {
      delta[key] = (delta[key] || 0) + amount;
    }
    function save() {
      if (!Object.keys(delta).length || !flightBook.connected()) return;
      const batch = delta;
      delta = {};
      lastSave = performance.now();
      // The worker commits batches in order. Docking and Reload extension
      // can wait for the last receipt before switching ships or contexts.
      controller.saved = flightBook.credit(batch).then(result => {
        if (!result || signal.aborted || !flightBook.connected()) return;
        hud.sync(result.totals.distance + (delta.distance || 0));
        if (document.hidden) return;
        hud.announce(result);
      }).catch(() => { if (!signal.aborted && !flightBook.connected()) stop(); });
    }

    // Copy the leader's last raster only on pose changes. A damped heading
    // lets both escorts bank around turns without two extra 3D renders.
    let course = Math.atan2(y-sy, x-sx), wingPose;
    function formation(now, dx, dy, dt, boosting) {
      if (!wingmen) return false;
      let trailing = false;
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
        const px = inset(sx+wing.x, innerWidth, 22), py = inset(sy+wing.y, innerHeight, 22);
        place(node, px, py);
        // Share the leader's projected nozzles, but sample each escort's
        // own path through turns and edge tucks. Ignore unpowered moves.
        if (!wing.showTrail) {
          wing.trail = element("canvas", "wing-trail");
          root.insertBefore(wing.trail, wings[0].node);
          wing.showTrail = createTrail(wing.trail, ports, 42/(isProbe ? 104 : 80), asset.skin);
        }
        const moving = !node.hidden && (dx || dy);
        if (wing.showTrail(now, px, py, boosting, moving ? px-wing.px : 0, moving ? py-wing.py : 0)) {
          trailing = true;
        }
        wing.px = px;
        wing.py = py;
        node.classList.toggle("gold", boosting);
        node.classList.toggle("asleep", sleeping);
        node.hidden = false;
      }
      wingPose = painted;
      return trailing;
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
    let lastMood = "", sleeping = false, petAt = null, petTimer;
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
    let trip = null, timer = 0, patrolStart = 0, remarks = 0;
    const nextRemark = () => patrolStart + (remarks+1)*15000;
    function later(delay, action) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = 0;
        if (signal.aborted || !host.isConnected) return stop();
        if (!document.hidden && explore && !arrowsOnly) action();
      }, delay);
    }
    function patrol() {
      patrolStart = performance.now();
      remarks = 0;
      wander();
    }
    function depart() {
      const distance = Math.hypot(trip.x-sx, trip.y-sy);
      const velocity = SHIP_SPEED*speed*.36;
      // Integrate a half-second ramp at each end, leaving a steady glide
      // in between. Short hops use two shorter ramps without a hard stop.
      const ramp = Math.min(distance, velocity*.5);
      const limit = trip.nap ? Infinity : Math.max(0,(nextRemark()-performance.now())/1000);
      const fraction = Math.min(1, limit*velocity/(distance+ramp || 1));
      trip.x = sx + (trip.x-sx)*fraction;
      trip.y = sy + (trip.y-sy)*fraction;
      if (fraction < 1) delete trip.topic;
      trip.ramp = ramp*fraction;
      trip.duration = (distance+ramp)*fraction;
      trip.progress = 0;
      bubble.hidden = true;
      wake();
    }
    function wander() {
      const angle = Math.random()*Math.PI*2;
      const length = 190 + Math.random()*160;
      const dest = (pos, delta, size, pad) => {
        const next = inset(pos+delta, size, pad);
        return Math.abs(next-pos) < Math.abs(delta)*.5 ? inset(pos-delta, size, pad) : next;
      };
      trip = { x:dest(sx, Math.cos(angle)*length, innerWidth, 130),
               y:dest(sy, Math.sin(angle)*length, innerHeight, 105) };
      if (remarks%2 === 0) {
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
      depart();
    }
    function nap() {
      trip = { x:inset(sx < innerWidth/2 ? 90 : innerWidth-90,innerWidth,60),
        y:inset(innerHeight-75,innerHeight,60), nap:true };
      depart();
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
        if (remarks === 4) nap();
        else wander();
      });
    }
    function speak() {
      trip.song = ++remarks%2 === 0;
      if (trip.song) return sing();
      say(quip());
      later(3100, wander);
    }
    function rest() {
      if (timer || grab || arrowsOnly || !explore || document.hidden || petAt !== null) return;
      if (!trip) later(10000, patrol);
      else if (trip.nap) {
        sleeping = true;
        ship.classList.add("asleep");
        bubble.dataset.mood = "sleepy";
        say("Zzz…");
        count("naps");
        later(35000, () => { lightUp(); patrol(); });
      }
      else {
        const remaining = nextRemark()-performance.now();
        if (remaining > 1800) later(550, wander);
        else later(Math.max(0,remaining), speak);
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
      lightUp();
      scanned = false;
      wake();
    }
    controller.configure = prefs => {
      if (Number.isFinite(prefs.speed)) speed = clamp(prefs.speed, .5, 3);
      if (typeof prefs.arrowsOnly === "boolean" && prefs.arrowsOnly !== arrowsOnly) {
        endGrab();
        arrowsOnly = prefs.arrowsOnly;
        bearing = null;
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
        for (const wing of wings) {
          wing.node.hidden = true;
          wing.trail?.remove();
          wing.trail = wing.showTrail = null;
        }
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
        // Other tabs advance the meter too. Only the tab earning a level celebrates it.
        if (area === "local" && updates.totals) {
          hud.sync((updates.totals.newValue?.distance || 0) + (delta.distance || 0));
        }
        if (area === "local" && updates.hudPosition) hud.position.sync(updates.hudPosition.newValue);
        if (area === "local") controller.configure({
          speed:updates.speed?.newValue, explore:updates.explore?.newValue,
          wingmen:updates.wingmen?.newValue, arrowsOnly:updates.arrowsOnly?.newValue
        });
      };
      storage.onChanged.addListener(changed);
      const beforeReload = (message, sender, reply) => {
        if (message.command !== "dock-for-reload" || sender.id !== flightBook.extensionId) return;
        Promise.resolve(stop()).then(() => reply(true));
        return true;
      };
      chrome.runtime.onMessage.addListener(beforeReload);
      signal.addEventListener("abort", () => {
        if (!flightBook.connected()) return;
        storage.onChanged.removeListener(changed);
        chrome.runtime.onMessage.removeListener(beforeReload);
      });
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

    function steer(distance, seconds = 0, travel = null) {
      const [vx, vy] = direction();
      // Exclude desktop scrollbars so the hotspot stays over page content.
      const viewport = document.compatMode === "BackCompat" ? document.body : document.documentElement;
      const width = Math.min(viewport?.clientWidth || innerWidth, innerWidth);
      const height = Math.min(viewport?.clientHeight || innerHeight, innerHeight);
      x = inset(x + (travel ? travel[0] : vx)*distance, width, EDGE);
      y = inset(y + (travel ? travel[1] : vy)*distance, height, EDGE);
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

    // Integrate the curved part of each turn, then the straight remainder.
    // The arc takes the same time on slow and high-refresh displays.
    function steerExplore(vx, vy, seconds, velocity) {
      const goal = Math.atan2(vy, vx);
      if (bearing === null || reduced) bearing = goal;
      const diff = Math.atan2(Math.sin(goal-bearing), Math.cos(goal-bearing));
      const angle = clamp(diff, -TURN_RATE*seconds, TURN_RATE*seconds);
      const arcTime = Math.abs(angle)/TURN_RATE;
      const mid = bearing + angle/2;
      const chord = 2*Math.sin(Math.abs(angle)/2)/TURN_RATE;
      const straight = seconds-arcTime;
      steer(velocity, seconds, [
        Math.cos(mid)*chord + vx*straight,
        Math.sin(mid)*chord + vy*straight
      ]);
      bearing = Math.abs(diff) <= TURN_RATE*seconds ? goal : bearing+angle;
      pressTravel += velocity*seconds;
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
      if (!host.isConnected || !flightBook.connected()) return stop();
      const now = performance.now();
      const dt = (now-last)/1000;
      const [vx, vy] = direction();
      const steering = vx !== 0 || vy !== 0;
      const boosting = leftShift && steering;
      const velocity = SHIP_SPEED*speed*(trip ? .36 : boosting ? BOOST : 1);
      // A tap is a fine nudge. Holding a direction uses elapsed time, never OS repeat.
      if (arrowsOnly) {
        if (steering) {
          const held = Math.max(0, now-Math.max(last, heldSince))/1000;
          steerExplore(vx, vy, held, velocity);
        } else bearing = null;
      } else if (keys.size) {
        const held = Math.max(0, now-Math.max(last, heldSince+85))/1000;
        steer(AIM_SPEED*speed*held, held);
      }
      last = now;
      const locked = (arrowsOnly || !keys.size) && !grab?.moving && now >= mouseUntil;
      const aimX = arrowsOnly ? cursorX : x, aimY = arrowsOnly ? cursorY : y;
      const atMouse = aimX === cursorX && aimY === cursorY;
      if (cursorDirty || atMouse !== wasAtMouse || !!trip !== wandering) {
        const grip = hovered === hud.startGame ? "pointer" : grab?.hudTarget ? "grabbing" :
          !grab && hud.position.hit(cursorX,cursorY) ? "grab" : "none";
        nativeCursor = sight(trip || document.hidden || document.pointerLockElement ? null : hovered,
          cursorX, cursorY, atMouse, grip);
        wasAtMouse = atMouse;
        wandering = !!trip;
        cursorDirty = false;
      }
      aim.classList.toggle("locked", locked);
      aim.hidden = !!trip || nativeCursor || !!grab?.hudTarget;
      label.hidden = !locked || aim.hidden || petAt !== null;
      place(aim, aimX, aimY);
      place(label, inset(aimX, innerWidth, 65), aimY < 68 ? aimY+52 : aimY-52);
      if (!locked || aim.hidden) {
        bracket.hidden = true;
        scanned = false;
      } else if (!scanned) {
        scan(aimX, aimY);
        scanned = true;
      }

      // The ship's heading and edge scrolling stay independent of the mouse.
      const tx = trip?.x ?? x, ty = trip?.y ?? y;
      const dx = bearing !== null ? Math.cos(bearing) : tx-sx;
      const dy = bearing !== null ? Math.sin(bearing) : ty-sy;
      const distance = Math.hypot(dx, dy);
      let step = velocity*dt, glide = 0;
      if (trip && trip.ramp > 0) {
        const t = trip.progress = Math.min(trip.duration, trip.progress+step);
        const tail = trip.duration-t;
        glide = Math.min(1,t/trip.ramp,tail/trip.ramp);
        const remaining = tail < trip.ramp ? tail*tail/(2*trip.ramp) :
          t < trip.ramp ? trip.duration-trip.ramp-t*t/(2*trip.ramp) : tail-trip.ramp/2;
        step = Math.max(0,distance-remaining);
      }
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

      // Turn into the flight path and level out before touching down.
      const cruise = trip ? glide : arrowsOnly ? Number(steering) : clamp((distance-step)/54, 0, 1);
      const heading = distance ? dx/distance : 0;
      const turn = cruise*Math.asin(.92*heading) + (1-cruise)*restYaw;
      const pitch = cruise*Math.atan2(.92*dy, .392*distance) + (1-cruise)*restTilt;
      // Roll the upper hull toward the viewer in both directions of drift.
      // Keep pitch independent so climbs and dives retain their depth.
      const lean = clamp((turn-yaw)*.37+(isProbe ? .35 : .57)*heading, -.82, .82);
      const response = trip ? 16 : arrowsOnly ? (steering ? 23 : 18) : 16/Math.max(.01, cruise);
      const ease = 1-Math.exp(-dt*response);
      yaw += (turn-yaw)*ease;
      tilt += (pitch-tilt)*ease;
      bank += (lean*cruise-bank)*ease;
      // Stop translating immediately, but let the nose and bank settle.
      const settling = arrowsOnly && !reduced && !flying && !!painted &&
        Math.max(Math.abs(yaw-restYaw),Math.abs(tilt-restTilt),Math.abs(bank)) > .004;
      if (!flying && !settling) {
        yaw = restYaw;
        tilt = restTilt;
        bank = 0;
      }
      const roll = petAt === null || reduced ? 1 : clamp((now-petAt)/780,0,1);
      const spin = roll < 1 ? Math.PI*2*roll*roll*(3-2*roll) : 0;
      const changed = !painted || Math.max(Math.abs(yaw-painted[0]), Math.abs(tilt-painted[1]), Math.abs(bank+spin-painted[2])) > .001;
      // Keep a deadline instead of rounding each interval to the nearest
      // display frame. Slow devices can skip poses without slowing the flight.
      const poseAtRest = !flying && !settling && roll === 1;
      if (changed && (now+.7 >= nextPaint || poseAtRest)) {
        const startPaint = performance.now();
        draw(yaw, tilt, bank+spin);
        painted = [yaw, tilt, bank+spin];
        cost += .08 * (Math.min(20, performance.now()-startPaint) - cost);
        if (cost > 9) rate = 20;
        else if (cost < 4) rate = 60;
        else if ((rate === 60 && cost > 5) || (rate === 20 && cost < 8)) rate = 30;
        const interval = 1000/rate;
        nextPaint = (poseAtRest || now-nextPaint >= interval ? now : nextPaint) + interval;
      }
      const trailing = showTrail(now, sx, sy, boosting, sx-fromX, sy-fromY);
      movePulses(now);
      if (!flying && locked) rest();
      const wingTrails = formation(now, sx-fromX, sy-fromY, dt, boosting);
      const busy = flying || settling || (!locked && !grab?.moving) || trailing || wingTrails || pulses.size || roll < 1;
      const crossedLevel = moved && hud.advance(moved);
      if (crossedLevel || !busy || now-lastSave >= 4000) save();
      if (busy) raf = requestAnimationFrame(tick);
    }

    function wake() {
      if (playing || raf || signal.aborted) return;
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
      window.addEventListener(event, e => {
        if (!flightBook.connected()) return stop();
        if (!playing || event === "pagehide") fn(e);
      }, { capture: true, signal });
    }
    hud.startGame.addEventListener("click", e => {
      e.stopPropagation();
      if (playing || signal.aborted) return;
      manual();
      release();
      save();
      playing = true;
      cancelAnimationFrame(raf);
      raf = 0;
      sight(null);
      host.style.setProperty("display","none","important");
      const resumeFlight = () => {
        playing = false;
        if (signal.aborted) return;
        host.style.removeProperty("display");
        hud.position.resize();
        hovered = document.elementFromPoint(cursorX,cursorY);
        cursorDirty = true;
        painted = null;
        steer(0);
        wake();
      };
      try {
        startCecInvasion({asset, model:ship, draw, signal, resumeFlight, reduced});
      } catch (err) {
        resumeFlight();
        throw err;
      }
    }, {signal});
    function trackCursor(e) {
      cursorX = clamp(e.clientX, 0, innerWidth-1);
      cursorY = clamp(e.clientY, 0, innerHeight-1);
      hovered = e.composedPath()[0];
      if (hovered === ship) hovered = document.elementFromPoint(cursorX, cursorY);
      cursorDirty = true;
    }
    listen("pointerover", e => {
      if (e.pointerType !== "mouse") return;
      hovered = e.composedPath()[0];
      cursorDirty = true;
      scanned = false;
      wake();
    });
    listen("pointerout", e => {
      if (e.pointerType !== "mouse" || e.relatedTarget) return;
      hovered = null;
      cursorDirty = true;
      wake();
    });
    listen("pointerlockchange", () => { cursorDirty = true; wake(); });
    // Wake a suspended overlay from an earlier extension version on relaunch.
    window.dispatchEvent(new Event("cec-probe-launch"));
    listen("cec-probe-launch", () => {});
    function endGrab() {
      if (!grab) return;
      const {id, moving, hudTarget} = grab;
      grab = null;
      if (moving) {
        dropClick = id;
        const capture = hudTarget ? hud.grip : ship;
        if (capture.hasPointerCapture(id)) capture.releasePointerCapture(id);
        if (hudTarget) hud.position.drop();
        mouseUntil = 0;
        scanned = false;
      }
      if (hudTarget) {
        hovered = root.elementFromPoint(cursorX,cursorY) || document.elementFromPoint(cursorX,cursorY);
        cursorDirty = true;
      }
      wake();
    }
    function drag(e) {
      if (!grab.moving) {
        // Small tremors on a normal click must still reach the website.
        if (Math.hypot(cursorX-grab.startX, cursorY-grab.startY) < 4) return;
        grab.moving = true;
        if (e.type === "pointermove") (grab.hudTarget ? hud.grip : ship).setPointerCapture(grab.id);
      }
      // Preserve the grab offset. Repositioning is not powered flight, so
      // don't add a trail, flight credit or edge scrolling during a drag.
      if (grab.hudTarget) {
        hud.position.move(cursorX-grab.offsetX, cursorY-grab.offsetY, grab.hudTarget);
      } else {
        x = sx = inset(cursorX-grab.offsetX, innerWidth, EDGE);
        y = sy = inset(cursorY-grab.offsetY, innerHeight, EDGE);
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      wake();
    }
    listen("pointerdown", e => {
      if (e.pointerType !== "mouse") return;
      dropClick = null;
      if (!arrowsOnly) manual();
      if (document.pointerLockElement) return;
      trackCursor(e);
      scanned = false;
      wake();
      if (e.button !== 0 || keys.size || e.altKey || e.ctrlKey || e.metaKey) return;
      const hudTarget = hud.position.hit(cursorX,cursorY);
      if (!hudTarget && (!arrowsOnly || Math.hypot(cursorX-sx,cursorY-sy) > 26)) return;
      grab = {id:e.pointerId, startX:cursorX, startY:cursorY,
        offsetX:cursorX-(hudTarget ? hud.position.left : sx),
        offsetY:cursorY-(hudTarget ? hud.position.top : sy), hudTarget, moving:false};
    });
    for (const type of ["dragstart","selectstart"]) {
      listen(type, e => { if (grab) e.preventDefault(); });
    }
    listen("pointermove", e => {
      if (e.pointerType !== "mouse" || document.pointerLockElement) return;
      trackCursor(e);
      if (grab?.id === e.pointerId) {
        if (e.buttons & 1) drag(e);
        else endGrab();
      } else if (!arrowsOnly) {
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
      if (e.pointerId !== grab?.id) { wake(); return; }
      trackCursor(e);
      drag(e);
      endGrab();
    });
    listen("pointercancel", e => { if (e.pointerId === grab?.id) endGrab(); });
    listen("lostpointercapture", e => {
      if (e.pointerId === grab?.id && e.composedPath()[0] === (grab.hudTarget ? hud.grip : ship)) endGrab();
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
      if (!keys.size) {
        heldSince = performance.now();
        pressTravel = 0;
      }
      keys.add(e.key);
      if (!arrowsOnly) steer(NUDGE);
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
      } else if (keys.has(e.key)) {
        // A tap shorter than one frame still moves four pixels. Don't
        // front-load that nudge on a hold, which caused a jump and pause.
        if (arrowsOnly && keys.size === 1 && pressTravel < NUDGE) steer(NUDGE-pressTravel);
        keys.delete(e.key);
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
    listen("visibilitychange", () => {
      if (document.hidden) sight(null);
      cursorDirty = true;
      manual(); save(); last = performance.now(); release();
    });
    listen("resize", () => {
      hud.position.resize();
      cursorX = clamp(cursorX, 0, innerWidth-1);
      cursorY = clamp(cursorY, 0, innerHeight-1);
      manual(); steer(0); scanned = false; wake();
    });
    listen("scroll", () => { manual(); cursorDirty = true; scanned = false; wake(); });
    listen("pagehide", stop);
    signal.addEventListener("abort", () => {
      endGrab();
      save();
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

// Critical Error Invasion — CEC's storefront game, adapted for the extension.
// Keep this entry point in the flight bundle for existing unpacked updaters.
globalThis.startCecInvasion = function startCecInvasion({asset,model,draw,signal,resumeFlight,reduced}){
 const limit=(v,lo,hi)=>Math.max(lo,Math.min(hi,v))
 const shell=document.createElement('div')
 shell.style.cssText='all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important'
 const shadow=shell.attachShadow({mode:'open'})
 const style=new CSSStyleSheet()
 style.replaceSync(`
#cec-invasion{
 --ice:#70eeff;--hot:#ff3795;--heading:Impact,sans-serif;--label:Consolas,monospace;
 position:fixed;inset:0;margin:0;width:100%;max-width:none;height:100%;max-height:none;
 padding:0;overflow:hidden;border:0;background:radial-gradient(ellipse at center,#09092199 10%,#030410b8 65%,#01020bf0);
 font:600 15px/1.4 CabinCEC,Arial,sans-serif;color:#fafaff;touch-action:none;user-select:none;
 overscroll-behavior:contain;color-scheme:dark;outline:0
}
#cec-invasion::backdrop{background:#05051933}
#cec-invasion *{box-sizing:border-box}
#cec-invasion [hidden]{display:none!important}
#cec-invasion canvas{display:block;position:absolute;inset:0;width:100%;height:100%;cursor:default}
#cec-invasion button{appearance:none;border:1px solid #8175a7;background:linear-gradient(#25213b,#100f20);color:white;display:grid;place-items:center;
 border-radius:9px;cursor:pointer;min-width:40px;height:40px;padding:0;font:700 16px CabinCEC,Arial,sans-serif;touch-action:none}
#cec-invasion button:is(:hover,:focus-visible){color:white;border-color:var(--ice);box-shadow:0 0 13px #45cff466;outline:0}
#cec-invasion button:active{transform:scale(.95)}
#cec-invasion svg{width:21px;height:21px;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;fill:none}
#cec-invasion .ivBar,#cec-invasion .ivHelp{position:absolute;left:0;right:0;display:flex;align-items:center;pointer-events:none}
#cec-invasion .ivBar{top:0;padding:calc(13px + env(safe-area-inset-top)) max(20px,env(safe-area-inset-right)) 14px max(20px,env(safe-area-inset-left));
 background:linear-gradient(110deg,#0b0c24fa,#090a1afa 60%,#190b22fa);
 gap:clamp(10px,2.3vw,40px);border-bottom:1px solid #453b69;box-shadow:0 6px 30px #0501198c;z-index:1}
#cec-invasion .ivBar:after{position:absolute;content:"";bottom:-1px;left:0;width:100%;height:1px;background:linear-gradient(90deg,var(--hot),transparent 28%,#4ae1ff88 52%,transparent 85%,var(--hot))}
#cec-invasion .ivBrand{display:flex;align-items:center;gap:12px;margin-right:auto;font:700 24px/.94 var(--heading);letter-spacing:.045em;text-transform:uppercase}
#cec-invasion .ivBrand svg{height:46px;width:46px;color:var(--hot);filter:drop-shadow(0 0 9px #ff178d80)}
#cec-invasion .ivBrand strong{display:block;color:var(--hot);letter-spacing:.16em;font-weight:700}
#cec-invasion .ivStat{display:grid;gap:4px;align-items:center;color:white}
#cec-invasion small{font:600 10px/1.15 var(--label);letter-spacing:.16em;text-transform:uppercase;color:#b7b5d8}
#cec-invasion .ivStat output{font:700 24px/1 var(--label);font-variant-numeric:tabular-nums}
#cec-invasion .ivStat b{color:var(--ice);font:700 23px/1 var(--label)}
#cec-invasion .ivHearts{display:flex;gap:4px;padding:4px 2px;height:24px;transform:skewX(-16deg)}
#cec-invasion .ivHearts i{width:22px;background:linear-gradient(#baffff,#2fcef8);box-shadow:0 0 9px #00caff88;border:1px solid #d7feff}
#cec-invasion .ivHearts .lost{background:#2b2543;border-color:#554367;box-shadow:none}
#cec-invasion .ivTools{display:flex;gap:8px;pointer-events:auto}
#cec-invasion .ivHelp{bottom:0;padding:22px 8px calc(16px + env(safe-area-inset-bottom));justify-content:center;gap:28px;background:linear-gradient(transparent,#060612e8)}
#cec-invasion .ivHelp span{display:flex;align-items:center;gap:8px;color:#dedaf1;font-size:14px}
#cec-invasion kbd{font:600 12px var(--label);text-transform:uppercase;background:#13172d;color:var(--ice);border:1px solid #505977;box-shadow:0 2px 0 #374066;border-radius:5px;padding:3px 7px}
#cec-invasion .ivPanel{position:absolute;inset:0;display:grid;align-content:center;justify-items:center;background:#030411bc;z-index:2;text-align:center;padding:16px}
#cec-invasion .ivPanel section{width:min(440px,100%);padding:34px 20px;background:linear-gradient(140deg,#1e1735f7,#0b0b20f7);border:1px solid #866298;border-top:2px solid var(--hot);box-shadow:0 0 70px #61004660,inset 0 0 40px #151432;border-radius:16px}
#cec-invasion .ivPanel small{color:var(--ice);font-size:12px}
#cec-invasion .ivPanel h2{font:700 clamp(35px,7vw,54px)/1 var(--heading);margin:12px 0;color:#fff;text-transform:uppercase}
#cec-invasion .ivPanel p{font:600 15px var(--label);color:#eee8ff;margin:18px 0 24px}
#cec-invasion .ivActions{display:flex;gap:12px;justify-content:center}
#cec-invasion .ivActions button{padding:0 20px;height:46px}
#cec-invasion .ivActions .ivGo{background:linear-gradient(#fa3097,#b00056);border:1px solid #ff89c6;box-shadow:0 0 22px #ff087d5c,inset 0 1px #ffe3eb9a,0 3px #790341}
#cec-invasion .ivActions .ivGo:hover{filter:brightness(1.2)}
#cec-invasion .ivPad{position:absolute;bottom:calc(14px + env(safe-area-inset-bottom));left:max(22px,env(safe-area-inset-left));right:max(22px,env(safe-area-inset-right));display:none;align-items:center;justify-content:space-between;pointer-events:none}
#cec-invasion .ivPad>*{pointer-events:auto;border-radius:50%;display:grid;place-items:center;touch-action:none}
#cec-invasion .ivStick{width:92px;height:92px;border:1px solid #6be3ffc9;background:radial-gradient(#0d4a6e80,#05192bbd);box-shadow:inset 0 0 10px #317594}
#cec-invasion .ivStick i{display:block;width:42px;height:42px;border-radius:50%;background:linear-gradient(#83e8ff,#1181c3);border:2px solid #a7f5ff;box-shadow:0 0 13px #009effab}
#cec-invasion .ivStick{position:relative}
#cec-invasion .ivStick::before,#cec-invasion .ivStick::after{position:absolute;pointer-events:none;color:var(--ice);font:700 16px Arial}
#cec-invasion .ivStick::before,#cec-invasion .ivStick::after{content:'';inset:auto 5%;height:10px;background:var(--ice);clip-path:polygon(0 50%,8% 0,8% 100%,0 50%,100% 50%,92% 0,92% 100%,100% 50%)}
#cec-invasion .ivStick::before{transform:rotate(90deg)}
#cec-invasion .ivStick i{z-index:1}
#cec-invasion .ivPad button{width:78px;height:78px;border-color:#ff9fd4;color:white;font:700 22px var(--heading);background:radial-gradient(#f0228e,#830441);box-shadow:inset 0 0 10px #ff9ac9,0 0 20px #e5005c80}
#cec-invasion .ivPad button.down{background:#ff4ba2}
#cec-invasion .ivTriggers{display:flex;align-items:center;gap:10px}
#cec-invasion .ivTriggers button{border-radius:50%}
#cec-invasion .ivTriggers .ivBoost{width:56px;height:56px;font-size:16px;color:#fff5b7;
 border-color:#ffdd77;background:radial-gradient(#b86807,#6d3108);box-shadow:0 0 15px #ffb12548}
#cec-invasion .ivTriggers .ivBoost.down{background:#f99215}
@media(pointer:coarse),(max-width:660px){
 #cec-invasion .ivPad{display:flex;flex-direction:row-reverse}
 #cec-invasion .ivHelp{display:none}
 #cec-invasion .ivBar{gap:12px;padding:calc(12px + env(safe-area-inset-top)) 12px 12px}
 #cec-invasion .ivBrand{font-size:16px;gap:5px}
 #cec-invasion .ivBrand svg{width:28px;height:32px}
 #cec-invasion .ivStat output,#cec-invasion .ivStat b{font-size:16px}
 #cec-invasion .ivHearts{height:16px;gap:3px;padding:2px}
 #cec-invasion .ivHearts i{width:11px}
 #cec-invasion small{font-size:8px;letter-spacing:.08em}
 #cec-invasion .ivTools{gap:5px}
 #cec-invasion .ivTools button{min-width:36px;height:36px}
}
@media(max-width:475px){
 #cec-invasion .ivBrand svg{display:none}
 #cec-invasion .ivBrand{font-size:14px}
 #cec-invasion .ivBar{gap:9px;padding-inline:9px}
}
@media(max-width:365px){
 #cec-invasion .ivBrand svg{display:block}
 #cec-invasion .ivBrand span{display:none}
}
@media(max-height:460px){
 #cec-invasion .ivBar{padding-block:6px}
 #cec-invasion .ivPanel section{padding:18px 12px}
 #cec-invasion .ivPad{bottom:6px}
 #cec-invasion .ivStick{width:70px;height:70px}
 #cec-invasion .ivPad button{width:64px;height:64px}
}

#cec-invasion .ivPanel section{max-height:calc(100dvh - 36px);overflow:auto;overscroll-behavior:contain;touch-action:pan-y;scrollbar-width:thin}
#cec-invasion .ivPanel:has(section){touch-action:pan-y}
#cec-invasion .ivPanel.final section{padding:22px;width:min(456px,100%)}
#cec-invasion .ivPanel.final h2{font-size:34px;margin:6px 0 0}
#cec-invasion .ivPanel.final p{margin:4px 0 14px;display:grid;gap:5px}
#cec-invasion .ivPanel.final p strong{font:700 52px/1 var(--label);color:#ff54aa;text-shadow:0 0 25px #ff0f7999}
#cec-invasion .ivNums{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;border-radius:10px;overflow:hidden;background:#423759}
#cec-invasion .ivNums span{display:grid;gap:4px;background:#110f24;font:700 17px var(--label);padding:10px 2px}
#cec-invasion .ivNums small{color:#bbb9da;letter-spacing:.06em}
#cec-invasion .ivSync{font-size:13px;color:#bebcdb;margin:10px 0 14px}
#cec-invasion .ivAward{position:absolute;bottom:16%;left:50%;transform:translateX(-50%);padding:9px 18px;border-radius:10px;pointer-events:none;white-space:nowrap;background:#0a1029f0;border:1px solid #ffa94790}
@media(max-height:560px){#cec-invasion .ivPanel.final section{padding:14px}#cec-invasion .ivNums span{padding-block:5px}}
#cec-invasion .ivDebris{position:absolute;inset:0;pointer-events:none;overflow:hidden;contain:strict}
#cec-invasion .ivPiece{position:absolute;top:0;left:0;display:grid;place-items:center;line-height:1;white-space:nowrap;
 color:white;text-align:center;transform-origin:center;will-change:transform;filter:drop-shadow(0 0 3px #ff4b75) drop-shadow(0 0 8px #ff4f2866)}
#cec-invasion .ivPiece img{display:block;width:100%;height:100%;min-width:0;min-height:0}
#cec-invasion .ivShard{filter:drop-shadow(0 0 4px #ff7d3e)}

 #cec-invasion { pointer-events:auto; direction:ltr; writing-mode:horizontal-tb; text-align:left }
 #cec-invasion .ivFaults {pointer-events:none}
 #cec-invasion .ivPiece canvas {position:static;display:block;width:100%;height:100%}
 #cec-invasion .ivBrand {font-size:20px}
 #cec-invasion .ivBar {box-sizing:border-box}
 #cec-invasion button:focus-visible {outline:2px solid #8decff}
 @media(max-width:660px){#cec-invasion .ivBrand{font-size:14px}}
 `)
 shadow.adoptedStyleSheets=[style]
 const ui=document.createElement('dialog')
 ui.id='cec-invasion'
 ui.setAttribute('aria-label','Critical Error Invasion')
 const ico=d=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>'
 const warning=ico('M12 2 23 21H1Z M12 9v5 M12 17h.01')
 ui.innerHTML=`<canvas aria-hidden="true"></canvas>
 <div class="ivBar">
 <div class="ivBrand">${warning}<span>Critical Error<strong>Invasion</strong></span></div>
 <div class="ivStat"><small>Shield</small><div class="ivHearts"><i></i><i></i><i></i></div></div>
 <div class="ivStat"><small>Wave</small><b>01</b></div>
 <div class="ivStat"><small>Score</small><output>000000</output></div>
 <div class="ivTools"><button type="button" aria-label="Pause">${ico('M8 5v14M16 5v14')}</button><button type="button" aria-label="Exit game">${ico('M6 6l12 12M18 6 6 18')}</button></div>
 </div>
 <div class="ivHelp"><span><kbd>← →</kbd> Turn</span><span><kbd>↑</kbd> Thrust</span><span><kbd>↓</kbd> Brake</span><span><kbd>Space</kbd> Fire</span><span><kbd>P</kbd> Pause</span><span><kbd>Esc</kbd> Exit</span></div>
 <div class="ivPad"><div class="ivStick" aria-label="Steer Probe"><i></i></div><div class="ivTriggers"><button type="button">FIRE</button><button type="button" class="ivBoost" aria-label="Hold to boost">Boost</button></div></div>
 <div class="ivAward" hidden></div>
 <div class="ivPanel" hidden><section><small>Critical Error Invasion</small><h2></h2><p></p><div class="ivResults"></div>
 <div class="ivActions"><button type="button" class="ivGo"></button><button type="button">Exit game</button></div></section></div>`
 const find=s=>ui.querySelector(s),canvas=find('canvas'),ctx=canvas.getContext('2d')

 const panel=find('.ivPanel'),resume=find('.ivGo'),pad=find('.ivPad'),stick=find('.ivStick'),fireBtn=find('.ivPad button')
 const hud=find('.ivBar'),stageNo=find('.ivStat b'),points=find('output'),shield=find('.ivHearts')
 const life=new AbortController()
 const on=(el,name,fn,opts={})=>el.addEventListener(name,fn,{...opts,signal:life.signal})
 const keys=new Set(),shots=[],rocks=[],sparks=[],stolen=new Map(),tags=[]
 const rand=(a,b)=>a+(b-a)*Math.random(),tau=Math.PI*2,polar=a=>({x:Math.cos(a),y:Math.sin(a)})

 const P={invasion:true,ox:0,oy:0,hx:0,hy:0,x:0,y:0,vx:0,vy:0,aim:-Math.PI/2,thrust:0}
 let W,H,topEdge,bottomEdge,small,radius,px,loop=0,prev=0,ended=false,paused=false,closed=false
 let elapsed,wave,health,score,invulnerable,nextShot,remaining,spawnWait,spawnIndex,banner,bannerTime,intermission,hitGlow
 let phase,phaseWave
 let stats,streak,shieldStart,won,awardClock
 const boostBtn=find('.ivBoost')
 let joyX=0,joyY=0,stickId=null,fireId=null,triggerId=null,boostId=null

 const awards={'first-fault':'First Fault','site-salvage':'Salvage Crew','shard-hunter':'Shard Hunter',
  'perfect-wave':'Untouchable','hot-streak':'Hot Streak','wave-five':'Firewall'}
 function unlock(id){
  if(won.includes(id))return
  won.push(id)
  const note=find('.ivAward')
  note.textContent='★  '+awards[id];note.hidden=false;awardClock=2.1
 }
 function result(){
  find('.ivPanel h2').textContent='Your Score'
  const total=document.createElement('strong')
  total.textContent=score.toLocaleString()+' pts'
  find('.ivPanel p').replaceChildren(total)
  const result=find('.ivResults'),nums=document.createElement('div')
  nums.className='ivNums'
  const hits=stats.errors+stats.parts+stats.fragments+stats.armorHits+stats.bosses
  for(const [label,num] of [['Wave',wave],['Bosses',stats.bosses],['Accuracy',(stats.shots?Math.round(100*hits/stats.shots):0)+'%'],
    ['Site parts',stats.parts],['Fragments',stats.fragments],['Best streak',stats.streak]]){
   const cell=document.createElement('span'),title=document.createElement('small')
   title.textContent=label;cell.append(title,String(num));nums.append(cell)
  }
  const medals=document.createElement('div')
  medals.className='ivSync'
  medals.textContent=won.map(id=>'★ '+awards[id]).join('  ')
  result.replaceChildren(nums,medals)
 }
 const stars=Array.from({length:95},()=>[Math.random(),Math.random(),rand(.4,1.6)])
 function layout(){
  const oldW=W,oldH=H
  W=ui.clientWidth;H=ui.clientHeight
  small=W<660||H<500
  radius=small?17:23
  topEdge=hud.offsetHeight+4
  bottomEdge=H-(pad.offsetWidth?Math.min(108,H*.21):H<450?30:54)
  px=Math.min(devicePixelRatio||1,1.6,Math.sqrt(2304000/Math.max(W*H,1)))
  canvas.width=Math.round(W*px);canvas.height=Math.round(H*px)
  ctx.setTransform(px,0,0,px,0,0)
  if(oldW&&oldH)for(const a of [P,...rocks,...shots,...sparks,...tags,...bolts]){
   a.x*=W/oldW;a.y*=H/oldH
   if(a.boss){
    a.r=bossRadius(a)
    if(a.origin){a.origin.x*=W/oldW;a.origin.y*=H/oldH}
   }
  }
  if(paused||ended)paint()
 }

 function restoreSite(){
  for(const anim of stolen.values())anim.cancel()
  stolen.clear();debris.replaceChildren();clearFaults()
  clearWords()
  siteParts.length=0
 }
 function clearInput(){
  releaseStick()
  keys.clear();fireId=triggerId=boostId=null;P.thrust=0
  boostBtn.classList.remove('down')
  fireBtn.classList.remove('down')
 }

 function quit(){
  if(closed)return
  closed=true;cancelAnimationFrame(loop);life.abort();releaseConversion();clearInput();restoreSite()
  ui.close();shell.remove();resumeFlight()
 }
 function updateHud(){
  stageNo.textContent=String(wave>6?wave-6:wave).padStart(2,'0')
  points.textContent=String(score).padStart(6,'0')
  shield.setAttribute('aria-label',health+' of 3 shields')
  Array.from(shield.children).forEach((el,n)=>el.classList.toggle('lost',n>=health))
 }
 function waveStart(){
  // Only advance after the previous wave and all its split pieces are gone.
  const next=wave<5?'site':wave===5?'final':cracked<facets.length?'shards':'errors'
  phaseWave=phase===next?phaseWave+1:1
  phase=next;wave++
  remaining=phase==='site'?Math.ceil(siteParts.length/(6-wave)):phase==='final'?0:
   phase==='shards'?Math.min(18,facets.length-cracked):Math.min(16,9+2*phaseWave)
  bossPending=phase==='site'||phase==='final'
  if(bossPending)prepareConversion(lineup[wave-1])
  ui.dataset.phase=phase
  stageNo.previousElementSibling.textContent=wave>6?'Endless':wave===6?'Final':'Wave'
  dirty=true
  shieldStart=health
  if(wave===5)unlock('wave-five')
  intermission=0;spawnWait=.15;spawnIndex=0
  banner=phaseWave===1?({site:'SITE BREACH',final:'BIG TITAN',shards:'ENDLESS MODE',errors:'CRITICAL ERROR'})[phase]:(wave>6?'ENDLESS ':'WAVE ')+String(wave>6?wave-6:wave).padStart(2,'0')
  bannerTime=wave===1?2.35:1.5
  updateHud()
 }
 function reset(){
  releaseConversion();restoreSite();clearInput()
  stats={shots:0,errors:0,parts:0,fragments:0,streak:0,armorHits:0,bosses:0,bossPoints:0};won=[];awardClock=streak=0
  find('.ivAward').hidden=true
  rocks.length=shots.length=sparks.length=tags.length=bolts.length=0
  delete ui.dataset.boss
  stageNo.removeAttribute('aria-label')
  ended=paused=false;panel.hidden=true;hud.inert=pad.inert=false
  lastPose=null;nextPose=0
  elapsed=wave=score=nextShot=hitGlow=0;health=3;invulnerable=2.4
  Object.assign(P,{x:W*.5,y:topEdge+(bottomEdge-topEdge)*.62,vx:0,vy:0,aim:-Math.PI/2})
  phase=null;collectParts()
  waveStart();play()
 }
 function suspend(over=false){
  if(closed||paused||ended)return
  cancelAnimationFrame(loop);clearInput();ended=over;paused=!over
  hud.inert=pad.inert=true;panel.hidden=false
  panel.classList.toggle('final',over)
  panel.querySelector('section').scrollTop=0
  if(over){releaseConversion();restoreSite();result()}
  else{
   find('.ivResults').replaceChildren()
   find('.ivPanel h2').textContent='Paused'
   find('.ivPanel p').textContent='Wave '+wave+'  ·  Score '+score
  }
  resume.textContent=over?'Play again':'Resume'
  resume.focus({preventScroll:true})
 }
 function play(){
  if(closed)return
  panel.hidden=true;hud.inert=pad.inert=false;paused=false
  const boss=rocks.find(a=>a.boss)
  if(boss?.art.failed){prepareConversion(boss.art.key);boss.art=conversion}
  ui.focus({preventScroll:true});prev=performance.now()
  cancelAnimationFrame(loop);loop=requestAnimationFrame(tick)
 }
 function spark(x,y,color,count=12,speed=150){
  for(let n=0;n<(reduced?3:count)&&sparks.length<140;n++){
   const a=rand(0,tau),v=rand(.2,1)*speed
   sparks.push({x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,t:rand(.2,.54),color})
  }
 }

// Take a finite inventory of visible artwork and typography. Rasterize only
// display content. Never copy markup, input values, listeners or live controls.
const store=document.body
const siteParts=[]
const debris=document.createElement('div')
debris.className='ivDebris'
debris.inert=true
ui.insertBefore(debris,canvas)
// Hide exactly the ranges that have lifted. The rest of a paragraph keeps
// its real layout and styling, including the background behind each word.
const liftId='cec-lift-'+crypto.getRandomValues(new Uint32Array(1))[0]
const wordMask=globalThis.Highlight&&CSS.highlights?new Highlight():null
const maskStyle=new CSSStyleSheet()
maskStyle.replaceSync('::highlight('+liftId+'){color:transparent;text-shadow:none;text-decoration-color:transparent}')
function clearWords(){
 if(!wordMask)return
 wordMask.clear()
 if(CSS.highlights.get(liftId)===wordMask)CSS.highlights.delete(liftId)
 const sheets=document.adoptedStyleSheets
 if(sheets.includes(maskStyle))document.adoptedStyleSheets=sheets.filter(sheet=>sheet!==maskStyle)
}
function conceal(part){
 if(part.range&&wordMask){
  if(!wordMask.size){
   document.adoptedStyleSheets=[...document.adoptedStyleSheets,maskStyle]
   CSS.highlights.set(liftId,wordMask)
  }
  wordMask.add(part.range)
  return
 }
 const el=part.el
 if(!el.isConnected||stolen.has(el))return
 const hide=part.range?{webkitTextFillColor:'transparent',textShadow:'none'}:{opacity:0}
 stolen.set(el,el.animate([hide,hide],{duration:1,fill:'both'}))
}
function collectParts(){
 // Only foreground objects go into this queue. Panels, margins and empty
 // space remain on the live page until the separate post-Titan fracture.
 const skip='script,style,noscript,template,iframe,object,embed,form,input,select,textarea,[contenteditable],[hidden],[role="textbox"],[role="combobox"],[role="searchbox"]'
 const walk=document.createTreeWalker(store,NodeFilter.SHOW_ELEMENT,{
  acceptNode(el){
   if(el.matches(skip)||el.isContentEditable||el.parentElement?.closest('svg'))return NodeFilter.FILTER_REJECT
   const s=getComputedStyle(el)
   if(s.display==='none'||s.opacity<.1||s.contentVisibility==='hidden')return NodeFilter.FILTER_REJECT
   return NodeFilter.FILTER_ACCEPT
  }
 })
 const layers=new WeakMap()
 const visible=(r,clip)=>r.width>=2&&r.height>=5&&r.bottom>clip.top&&r.right>clip.left&&r.top<clip.bottom&&r.left<clip.right
 const viewport={top:0,left:0,right:W,bottom:H}
 let words=0
 for(let el=store,inspected=0;el&&inspected++<12000;el=walk.nextNode()){
  if(el.isContentEditable)continue
  const parent=layers.get(el.parentElement)
  const clip=parent?.clip||viewport
  const style=getComputedStyle(el),box=el.getBoundingClientRect()
  const raised=style.position==='fixed'||style.position==='sticky'
  const layer=(parent?.layer||0)+(Number(style.zIndex)||0)+(raised?1:0)
  const cropX=style.overflowX!=='visible',cropY=style.overflowY!=='visible'
  layers.set(el,{layer,clip:el===store?viewport:{
   top:cropY?Math.max(box.top,clip.top):clip.top,bottom:cropY?Math.min(box.bottom,clip.bottom):clip.bottom,
   left:cropX?Math.max(box.left,clip.left):clip.left,right:cropX?Math.min(box.right,clip.right):clip.right
  }})
  if(style.visibility!=='visible'||(!visible(box,clip)&&style.display!=='contents'&&el!==store))continue
  const img=el.matches('img,canvas,video,svg')
  const button=el.matches('button,[role="button"]')&&!el.childElementCount&&el.textContent.trim()
  const add=(bounds,range=null)=>{
   const w=bounds.width,h=bounds.height
   const u=limit((bounds.x+w/2)/W,.01,.99),v=limit((bounds.y+h/2)/H,.01,.99)
   siteParts.push({el,box:bounds,style,img,range,layer,w,h,u,v})
  }
  if(img||button){
   if(box.width<8||box.height<8||el.matches('img')&&!el.naturalWidth)continue
   add(box)
   continue
  }
  // A short label sheds individual words. On prose-heavy pages gather
  // adjacent words into readable runs on the same line to bound wave length.
  for(const node of el.childNodes){
   if(node.nodeType!==3||!node.data.trim())continue
   let run=null,count=0
   const group=node.length>75||words>60?5:1
   const flush=()=>{
    if(run)add(run.getBoundingClientRect(),run)
    run=null;count=0
   }
   const range=document.createRange()
   for(const match of node.data.matchAll(/\S+/gu)){
    if(++words>5000)break
    range.setStart(node,match.index)
    range.setEnd(node,match.index+match[0].length)
    const r=range.getBoundingClientRect()
    if(r.top>clip.bottom&&style.writingMode==='horizontal-tb')break
    if(!visible(r,clip))continue
    if(run){
     const prev=run.getBoundingClientRect()
     // Keep punctuation with its word so a lone dot never becomes an enemy.
     const separator=/^[·•|/,:;.—–-]+$/.test(match[0])
     if((count>=group&&!separator)||Math.abs(prev.y-r.y)>3||Math.max(prev.right,r.right)-Math.min(prev.left,r.left)>260)flush()
    }
    if(!run)run=range.cloneRange()
    else run.setEnd(node,range.endOffset)
    count++
   }
   flush()
  }
 }
}
function drawLabel(g,value,style,x,y,w,h){
 const transform=style.textTransform
 if(transform==='uppercase')value=value.toUpperCase()
 if(transform==='lowercase')value=value.toLowerCase()
 if(transform==='capitalize')value=value.replace(/(^|\s)\S/g,c=>c.toUpperCase())
 g.font=style.fontStyle+' '+style.fontWeight+' '+style.fontSize+' '+style.fontFamily
 g.textBaseline='middle';g.textAlign='center'
 if(style.letterSpacing!=='normal')g.letterSpacing=style.letterSpacing
 const [r,green,b]=style.color.match(/[\d.]+/g)||[]
 const dark=.21*r+.72*green+.07*b<100
 g.fillStyle=dark||style.color==='rgba(0, 0, 0, 0)'?'#c6f9ff':style.color
 g.fillText(value,x+w/2,y+h/2,w)
}
function drawObject(g,item){
 const {el,box:r,style:s}=item
 const {x,y,width:w,height:h}=r
 if(item.range){
  drawLabel(g,item.range.toString().trim().replace(/\s+/g,' '),s,x,y,w,h)
  return
 }
 g.fillStyle=s.backgroundColor
 g.beginPath();g.roundRect(x,y,w,h,Math.max(0,parseFloat(s.borderRadius)||0))
 g.fill();g.clip()
 if(!item.img){
  drawLabel(g,el.textContent.trim(),s,x,y,w,h)
  return
 }

 if(el.localName!=='svg'){
  try{
   g.save()
   const iw=el.naturalWidth||el.videoWidth||el.width,ih=el.naturalHeight||el.videoHeight||el.height
   const ratio=(s.objectFit==='contain'?Math.min:Math.max)(w/iw,h/ih)
   const dw=s.objectFit==='fill'?w:iw*ratio,dh=s.objectFit==='fill'?h:ih*ratio
   g.beginPath();g.rect(x,y,w,h);g.clip()
   g.drawImage(el,x+(w-dw)*.5,y+(h-dh)*.5,dw,dh)
   return
  }catch{}finally{g.restore()}
 }else{
  const view=el.viewBox?.baseVal
  if(view?.width&&view.height&&el.querySelector('path[d]')){
   g.save();g.translate(x,y);g.scale(w/view.width,h/view.height);g.translate(-view.x,-view.y)
   let painted=false
   for(const p of Array.from(el.querySelectorAll('path[d]')).slice(0,60)){
    const path=new Path2D(p.getAttribute('d')||''),paint=getComputedStyle(p)
    if(paint.fill!=='none'){g.fillStyle=paint.fill;g.fill(path);painted=true}
    if(paint.stroke!=='none'){g.strokeStyle=paint.stroke;g.lineWidth=parseFloat(paint.strokeWidth)||1;g.stroke(path);painted=true}
   }
   g.restore()
   if(painted)return
  }
 }
 // External SVG references and unavailable video frames still need a visible target.
 g.fillStyle='#86f3ff'
 g.beginPath();g.moveTo(x+w/2,y);g.lineTo(x+w,y+h/2)
 g.lineTo(x+w/2,y+h);g.lineTo(x,y+h/2);g.fill()
}
function takePart(){
 const first=wave===1&&spawnIndex===0
 const rank=p=>{
  const dx=Math.abs(p.u*W-P.x),dy=P.y-p.v*H
  if(first)return (dy>90?1000:0)-dx+dy*.25
  return (Math.hypot(dx,dy)>Math.min(146,W*.3)?3000:0)+
   (p.img===!!(spawnIndex%2)?300:0)+Math.min(250,p.w+p.h)
 }
 // Finish raised controls and labels before artwork underneath them.
 const best=siteParts.reduce((a,b)=>a.layer!==b.layer?(a.layer>b.layer?a:b):rank(a)>=rank(b)?a:b)
 siteParts.splice(siteParts.indexOf(best),1)
 const live=best.range?best.range.getBoundingClientRect():best.el.getBoundingClientRect()
 if(live.width&&live.height&&best.el.isConnected)best.box=live
 const {width:w,height:h,left,top}=best.box
 const x=limit(left+w/2,0,W),y=limit(top+h/2,topEdge,bottomEdge)
 const image=document.createElement('canvas'),resolution=Math.min(2,640/Math.max(w,h))
 image.width=Math.ceil(w*resolution);image.height=Math.ceil(h*resolution)
 const g=image.getContext('2d')
 g.scale(resolution,resolution);g.translate(-left,-top)
 drawObject(g,best)
 conceal(best)
 const node=document.createElement('div')
 node.className='ivPiece'
 node.dataset.kind=best.range?'word':best.img?'art':'control'
 node.style.width=w+'px';node.style.height=h+'px'
 node.append(image)
 debris.append(node)
 spark(x,y,'#ff8e5e',12,94)
 const scale=limit((small?83:134)/Math.max(w,h),.08,Math.min(2,Math.max(1.3,20/h)))
 return {x,y,w,h,node,scale}
}

function breakPiece(a,side){
 const src=a.part
 const node=src.node.cloneNode(true)
 node.firstChild.getContext('2d').drawImage(src.node.firstChild,0,0)
 const seam='50% 0, 44% 27%, 55% 43%, 46% 66%, 53% 80%, 47% 100%'
 node.style.clipPath='polygon('+(side<0?'0 0, '+seam+', 0 100%':'100% 0, '+seam+', 100% 100%')+')'
 node.classList.add('ivShard')
 debris.append(node)
 return {...src,node,startScale:pieceScale(a)}
}
// Collisions and drawing use the same size, even between rendered frames.
function pieceScale(a){
 const p=a.part
 const t=limit(a.age/.98,0,1),k=t*t*(3-2*t)
 const start=p.startScale??1,end=p.scale*(a.fragment?.75:1)
 return start+(end-start)*k
}
function flyPiece(a){
 const p=a.part,t=limit(a.age/.98,0,1),scale=pieceScale(a)
 const angle=a.angle,x=a.x-p.w/2,y=a.y-p.h/2
 const offset=a.fragment?-a.fragment*p.w*.25:0
 p.node.style.transform='translate3d('+x+'px,'+y+'px,0) rotate('+angle+'rad) scale('+scale+') translateX('+offset+'px)'
 if(t<1)p.node.style.opacity=String(.56+.44*t*t*(3-2*t))
 else if(p.node.style.opacity!=='1')p.node.style.opacity='1'
 if(!a.fragment&&t<1&&!reduced){
  ctx.globalAlpha=(1-t)*.85
  const x0=p.x-p.w/2,y0=p.y-p.h/2
  for(let i=0;i<3;i++){
   const row=y0+p.h*(i+1)*.25
   line(x0,row,x0+p.w*(1-t),row,'#ff397d',1.5)
  }
  ctx.globalAlpha=1
 }
}
// A shot gets its full glow plus a little extra on broken pieces. Only the
// pilot's central hull takes damage. Antennae and warning rings are safe.
const pilotCore=()=>radius*.45
const chargeCore=.62

// First contact along a single simulation step, as a fraction from 0 to 1.
function circleContact(x,y,dx,dy,r){
 const outside=x*x+y*y-r*r
 if(outside<=0)return 0
 const toward=-(x*dx+y*dy)
 if(toward<=0)return Infinity
 const det=toward*toward-(dx*dx+dy*dy)*outside
 if(det<0)return Infinity
 const t=outside/(toward+Math.sqrt(det))
 return t<=1?t:Infinity
}
// Sweep the pulse against the edges and rounded corners of a convex piece.
// Testing just the closest point to its center misses the tips of thin words.
function polygonContact(x,y,dx,dy,points,pad){
 let first=Infinity,inside=true
 for(let i=0;i<points.length;i++){
  const [ax,ay]=points[i],[bx,by]=points[(i+1)%points.length]
  const ex=bx-ax,ey=by-ay,len2=ex*ex+ey*ey
  const u=x-ax,v=y-ay
  const cross=ex*v-ey*u
  if(cross<0)inside=false
  first=Math.min(first,circleContact(u,v,dx,dy,pad))
  if(first===0)return 0
  if(cross>0)continue
  const gap=-cross-pad*Math.sqrt(len2),speed=ex*dy-ey*dx
  if(gap>0&&speed<=0)continue
  const t=gap<=0?0:gap/speed
  if(t>1||t>=first)continue
  const along=(u+dx*t)*ex+(v+dy*t)*ey
  if(along>=0&&along<=len2)first=t
 }
 return inside?0:first
}
function contact(a,x,y,dx,dy,shot){
 if(a.boss&&a.age<a.intro)return Infinity
 const pad=shot?(small?9:11)+(a.fragment?3:0):pilotCore()
 if(!a.part&&!a.facet){
  const size=shot?1:a.boss?chargeCore:.87
  return circleContact(x,y,dx,dy,a.r*size+pad)
 }
 const c=Math.cos(a.angle),s=Math.sin(a.angle)
 const u=x*c+y*s,v=y*c-x*s,du=dx*c+dy*s,dv=dy*c-dx*s
 if(a.facet){
  const f=a.facet,k=facetScale(a)*(shot?1:.9)
  const vertices=f.points.map(([px,py])=>[(px-f.u)*W*k,(py-f.v)*H*k])
  return polygonContact(u,v,du,dv,vertices,pad)
 }
 const p=a.part,k=pieceScale(a)*(shot?1:.88)
 const w=p.w*k*(a.fragment?.25:.5),h=p.h*k*.5
 if(Math.abs(u)>w+pad+Math.abs(du)||Math.abs(v)>h+pad+Math.abs(dv))return Infinity
 return polygonContact(u,v,du,dv,[[-w,-h],[w,-h],[w,h],[-w,h]],pad)
}

// One persistent break layer behind the moving objects. Each section leaves
// a hole in the page, then tumbles away. Coordinates survive screen rotation.
const faultLayer=document.createElement('canvas')
faultLayer.className='ivFaults'
faultLayer.setAttribute('aria-hidden','true')
ui.insertBefore(faultLayer,debris)
const faultCtx=faultLayer.getContext('2d')
const facets=[],grid=[],divisions=6
let cracked=0,dirty=false
for(let y=0;y<=divisions;y++){
 const line=[]
 for(let x=0;x<=divisions;x++)line.push([(x+(x>0&&x<divisions?rand(-.29,.29):0))/divisions,(y+(y>0&&y<divisions?rand(-.29,.29):0))/divisions])
 grid.push(line)
}
for(let y=0;y<divisions;y++)for(let x=0;x<divisions;x++){
 const a=grid[y][x],b=grid[y][x+1],c=grid[y+1][x+1],d=grid[y+1][x]
 const faces=(x+y)%2?[[a,b,d],[b,c,d]]:[[a,b,c],[a,c,d]]
 for(const points of faces)facets.push({points,u:(points[0][0]+points[1][0]+points[2][0])/3,v:(points[0][1]+points[1][1]+points[2][1])/3,spin:rand(-1.2,1.2)})
}
// Break through the center first and spread to the edges.
facets.sort((a,b)=>Math.hypot(a.u-.5,a.v-.5)-Math.hypot(b.u-.5,b.v-.5))
function clearFaults(){
 cracked=0;dirty=false
 faultLayer.width=1;faultLayer.height=1
 texture.width=texture.height=1;delete texture.dataset.drawn
}
// Sample only the remaining panel colors for the tumbling triangles.
// The unbroken areas stay transparent over the real site.
const texture=document.createElement('canvas')
function facetScale(a){
 const t=limit(a.age/.74,0,1)
 return 1+(a.targetScale-1)*t*t*(3-2*t)
}
function drawFacet(a){
 const f=a.facet,scale=facetScale(a)
 ctx.save()
 ctx.translate(a.x,a.y);ctx.rotate(a.angle);ctx.scale(scale,scale)
 ctx.beginPath()
 for(const [u,v] of f.points)ctx.lineTo((u-f.u)*W,(v-f.v)*H)
 ctx.closePath()
 ctx.save()
 ctx.clip()
 ctx.drawImage(texture,-f.u*W,-f.v*H,W,H)
 ctx.fillStyle='#834ca955';ctx.fill()
 ctx.restore()
 ctx.strokeStyle='#ff7dbb';ctx.lineWidth=1.8/scale;ctx.stroke()
 ctx.fillStyle='#ffbce5'
 ctx.beginPath();ctx.arc(0,0,2.3/scale,0,tau);ctx.fill()
 ctx.restore()
}
function nextFacet(){
 // Prefer pieces clear of the pilot. Take the closest ones last, never omit them.
 let index=cracked
 for(let i=cracked;i<facets.length;i++){
  const f=facets[i]
  if(Math.hypot(f.u*W-P.x,f.v*H-P.y)>Math.min(170,W*.35)){index=i;break}
 }
 const f=facets[index]
 facets[index]=facets[cracked];facets[cracked++]=f
 dirty=true
 return f
}
function paintFaults(){
 if(phase==='site'||phase==='final'||ended)return
 const scale=Math.min(1,1100/W,1100/H)
 const w=Math.round(W*scale),h=Math.round(H*scale)
 if(faultLayer.width!==w||faultLayer.height!==h){
  faultLayer.width=w;faultLayer.height=h;dirty=true
 }
 if(!dirty)return
 dirty=false
 if(texture.width!==w||texture.height!==h||!texture.dataset.drawn){
  texture.width=w;texture.height=h
  const t=texture.getContext('2d')
  const grad=t.createRadialGradient(w*.63,h*.41,0,w*.56,h*.54,Math.max(w,h)*.76)
  grad.addColorStop(0,'#2c1a46');grad.addColorStop(.45,'#131532');grad.addColorStop(1,'#070816')
  t.fillStyle=grad;t.fillRect(0,0,w,h)
  t.save()
  t.scale(w/W,h/H)
  // Sample the shell only after the last encounter. No foreground text or
  // image can reappear in the shards. Do not fetch CSS background URLs.
  const boxes=store.querySelectorAll('main,section,article,header,nav,aside,footer,div,li,table,td')
  for(let i=0;i<Math.min(boxes.length,5000);i++){
   const el=boxes[i]
   if(el.closest('form,[contenteditable],[hidden]')||stolen.has(el))continue
   const rect=el.getBoundingClientRect()
   if(rect.width<8||rect.height<8||rect.right<0||rect.bottom<0||rect.x>W||rect.y>H)continue
   const s=getComputedStyle(el)
   if(s.backgroundColor==='rgba(0, 0, 0, 0)'||s.visibility!=='visible'||s.opacity<.1)continue
   t.fillStyle=s.backgroundColor
   t.beginPath();t.roundRect(rect.x,rect.y,rect.width,rect.height,parseFloat(s.borderRadius)||0);t.fill()
  }
  t.restore()
  t.fillStyle='#0c0a2655';t.fillRect(0,0,w,h)
  for(const [u,v,s] of stars){
   t.fillStyle=s>1.3?'#c8f8ff':'#baaef1'
   t.fillRect(u*w,v*h,s,s)
  }
  texture.dataset.drawn='yes'
 }
 const g=faultCtx
 g.clearRect(0,0,w,h);g.fillStyle='#000'
 if(cracked===facets.length){g.fillRect(0,0,w,h);return}
 for(let i=0;i<cracked;i++){
  g.beginPath()
  for(const [u,v] of facets[i].points)g.lineTo(u*w,v*h)
  g.closePath();g.fill()
  g.lineWidth=1.4;g.strokeStyle='#000';g.stroke()
 }
}

// Reuse the three paths from CEC's trophy artwork. The ring shows the hits left.
const cecPaths=[
      'M564.01,626.18 C556.46,640.43 548.82,654.23 541.42,668.16 C537.28,675.95 533.11,683.77 529.71,691.90 C525.59,701.77 529.14,711.52 536.40,714.84 C537.94,715.54 539.77,715.95 541.46,715.95 C565.78,716.02 590.09,716.00 614.70,716.00 C614.70,740.26 614.70,764.34 614.70,788.77 C613.39,788.84 611.95,788.99 610.52,788.99 C594.52,789.01 578.52,788.90 562.52,789.02 C526.27,789.29 490.02,789.70 453.77,789.99 C441.11,790.09 433.39,783.18 429.86,770.83 C425.56,755.76 429.63,742.36 436.32,729.23 C443.74,714.66 451.26,700.14 458.80,685.64 C464.66,674.38 470.65,663.18 476.53,651.94 C486.03,633.75 495.46,615.53 504.98,597.35 C513.40,581.27 521.96,565.25 530.36,549.16 C536.00,538.36 541.38,527.42 547.22,516.73 C547.74,515.77 551.23,515.32 552.49,516.07 C559.13,520.01 565.57,524.30 571.94,528.68 C578.69,533.32 585.28,538.22 591.95,542.99 C596.24,546.05 600.56,549.07 604.67,551.97 C600.77,558.89 596.89,565.56 593.21,572.33 C587.81,582.28 582.53,592.28 577.23,602.28 C573.78,608.81 570.44,615.39 566.95,621.89 C566.19,623.31 565.01,624.50 564.01,626.18 z',
      'M898.20,523.56 C903.67,533.82 908.98,543.74 914.25,553.67 C922.85,569.85 931.51,586.00 939.99,602.25 C948.09,617.77 955.92,633.44 964.02,648.97 C973.17,666.47 982.69,683.79 991.68,701.37 C998.47,714.63 1005.04,728.02 1011.03,741.65 C1014.77,750.15 1015.55,759.77 1013.28,768.54 C1011.17,776.67 1007.06,784.74 998.89,789.11 C997.42,789.90 995.08,789.01 993.14,789.01 C980.48,788.98 967.82,788.98 955.15,788.98 C914.33,788.98 873.50,788.94 832.67,789.08 C828.48,789.10 826.87,788.21 826.89,783.61 C826.93,764.88 826.55,746.16 826.33,727.43 C826.30,725.21 826.17,722.98 826.38,720.78 C826.68,717.55 827.91,715.84 831.90,715.88 C854.56,716.13 877.23,715.84 899.89,716.11 C906.23,716.18 911.20,713.29 914.28,708.92 C918.53,702.91 918.46,695.62 914.49,689.02 C906.16,675.20 897.23,661.72 889.36,647.65 C877.14,625.75 865.61,603.47 853.77,581.36 C849.07,572.60 844.26,563.91 839.74,555.06 C839.21,554.04 839.74,551.61 840.63,550.89 C844.96,547.39 849.59,544.27 854.08,540.99 C864.75,533.18 875.37,525.31 886.10,517.59 C888.15,516.11 890.62,515.21 893.53,513.72 C895.06,516.95 896.54,520.09 898.20,523.56 z',
      'M682.00,285.00 C685.82,278.81 689.57,272.97 693.41,267.18 C697.58,260.91 702.91,255.84 710.00,253.13 C718.65,249.81 726.14,253.09 732.22,258.97 C736.98,263.57 741.04,269.02 744.78,274.52 C757.56,293.31 770.05,312.30 782.69,331.19 C784.72,334.22 786.95,337.11 789.77,341.00 C782.68,341.00 776.61,341.00 770.54,341.00 C763.21,341.00 755.86,340.63 748.56,341.13 C743.73,341.46 741.38,339.00 739.09,335.57 C734.12,328.17 729.63,320.30 721.38,315.86 C716.39,313.17 710.78,314.33 707.29,318.79 C702.05,325.47 696.91,332.23 691.58,338.84 C690.75,339.88 689.15,340.89 687.90,340.91 C673.75,341.05 659.60,341.00 644.28,341.00 C657.13,322.03 669.55,303.70 682.00,285.00 z'
].map(d=>new Path2D(d))
function paintLogo(a){
 const r=a.r,pulse=reduced?.5:.5+.5*Math.sin(elapsed*5.6),flash=elapsed-a.lastHit<.095
 ctx.save();ctx.translate(a.x,a.y)
 ctx.fillStyle='#160818ed';ctx.beginPath();ctx.arc(0,0,r,0,tau);ctx.fill()
 const arc=tau/a.maxHp
 for(let i=0;i<a.maxHp;i++)ring(0,0,r,i<a.hp?'#ff3356':'#65223c',3,i*arc+.045,(i+1)*arc-.045)
 ctx.save()
 ctx.scale(r/372,r/372);ctx.translate(-722,-521)
 ctx.shadowColor='#ff0033';ctx.shadowBlur=6+12*pulse
 ctx.fillStyle=flash?'#ffe7e9':'rgb(255,'+Math.round(15+57*pulse)+',65)'
 for(const path of cecPaths)ctx.fill(path)
 ctx.restore()
 text('!',0,0,flash?'#fff':'#ff6b82','bold '+Math.round(r*.91)+'px Flight, sans-serif')
 text(String(a.hp),0,r*.63,'#fff','bold '+Math.max(11,Math.round(r*.28))+'px CecMono,monospace')
 ctx.restore()
}

// CEC desktop lineup, from the two outside cases inward. Big Titan gets
// its own entrance and volley patterns after the fifth escort falls.
const lineup=['destroyer','titan','cruiser','dreadnaught','battlecruiser','titan']
const bossColors=['#57edff','#ffad53','#cd8fff','#ff5598','#69ffc7','#ff3866']
const bolts=[]
let bossPending=false,conversion=null
function bossStage(stage){
 if(ui.dataset.bossStage!==stage)ui.dataset.bossStage=stage
}
function releaseConversion(){
 if(conversion){
  conversion.controller.abort()
  conversion.sheet?.close()
  conversion=null
 }
 delete ui.dataset.bossStage
 delete ui.dataset.bossModel
}
async function loadHull(key){
 if(globalThis.chrome?.runtime?.id)
  return chrome.runtime.sendMessage({command:'invasion-hull',ship:key})
 // Local file preview has no extension service worker.
 const script=document.createElement('script')
 const original=globalThis.cursorProbeAsset
 script.src='models/'+key+'.js'
 return new Promise((resolve,reject)=>{
  script.onload=()=>{
   script.remove()
   resolve(globalThis.cursorProbeAsset)
   globalThis.cursorProbeAsset=original
  }
  script.onerror=()=>{script.remove();reject(Error('Hull unavailable'))}
  document.head.append(script)
 })
}
async function prepareConversion(key){
 releaseConversion()
 const controller=new AbortController()
 const art=conversion={controller,loading:true,key}
 try{
  const hull=await loadHull(key)
  if(art!==conversion)return
  if(!hull||hull.id!==key||hull.skin||!hull.conversion)throw Error('Missing boss')
  const {width,height,columns,bounds,webp}=hull.conversion
  const data=Uint8Array.from(atob(webp),c=>c.charCodeAt(0))
  const sheet=await createImageBitmap(new Blob([data],{type:'image/webp'}))
  if(art!==conversion){sheet.close();return}
  Object.assign(art,{sheet,width,height,columns,bounds})
  art.model=await loadInvasionModel(hull,small,controller.signal)
 }catch{
  art.failed=true
 }finally{art.loading=false}
}
function enterBoss(){
 bossPending=false
 const final=phase==='final',index=wave-1,key=lineup[index]
 const name=final?'Big Titan':fleet[key]
 const hp=final?36:6+index*2
 const b={boss:true,final,index,name,art:conversion,arrival:reduced?.35:final?2.95:1.65,intro:Infinity,
  hp,maxHp:hp,tint:bossColors[index],age:0,lastHit:-1,x:W/2,y:topEdge,cycle:-1,lastVolley:0,
  aims:[],charging:false,contacted:false}
 b.r=bossRadius(b)
 b.size=final?b.r*2.8:Math.min(100,W*.2)
 b.origin={x:final?W/2:index%2?W+b.size:-b.size,y:final?topEdge-b.r*2:topEdge+b.r,size:b.size}
 b.x=b.origin.x;b.y=b.origin.y
 shots.length=0
 rocks.push(b)
 ui.dataset.boss=name
 bossStage('arrival')
 bannerTime=0
 stageNo.setAttribute('aria-label',(final?'Final boss ':'Boss ')+name)
}
function drawBossHull(b){
 const a=b.art,clock=b.age-b.arrival
 const {sheet,width,height,columns,bounds,model}=a
 if(!sheet)return
 const progress=limit(clock/(b.duration||1),0,1)
 const blend=model?ease((clock-(b.duration||1))/.32):0
 if(blend<1){
  const frame=Math.round(progress*(bounds.length-1))
  const [left,top,w,h]=bounds[frame]
  const size=b.size/Math.max(w,h)
  ctx.save();ctx.globalAlpha*=1-blend
  ctx.drawImage(sheet,frame%columns*width+left,Math.floor(frame/columns)*height+top,w,h,
    -w*size/2,-h*size/2,w*size,h*size)
  ctx.restore()
 }
 if(!blend)return
 const target=b.target&&!b.contacted?{x:b.target.u*W,y:topEdge+b.target.v*(bottomEdge-topEdge)}:P
 model.paint(b.age,target.x-b.x,target.y-b.y,reduced,b.intro-b.age,b.charging)
 if(ui.dataset.bossModel!==model.key)ui.dataset.bossModel=model.key
 const size=b.size*model.scale
 ctx.globalAlpha*=blend
 ctx.drawImage(model.canvas,-size/2,-size/2,size,size)
}

async function loadInvasionModel(asset,compact,signal){
 const key=asset.id
 const size=key==='titan'?(compact?240:328):(compact?160:224)
 const canvas=document.createElement('canvas')
 canvas.width=canvas.height=size
 const draw=await createShip(canvas,asset)
 if(signal.aborted)return null
 signal.addEventListener('abort',()=>{canvas.width=canvas.height=0},{once:true})
 // The flight renderer projects the nose along +X. Start in a three-quarter view
 // and lean into turns as in Cursor Probe. Repaint the mesh independently of motion.
 const probe=key==='probe'
 const pose={yaw:probe?.64:1.06,tilt:probe?.16:.54,bank:-.08}
 let next=0,cost=3,last=-1
 function paint(age,dx,dy,still,reveal,charging){
  if(last>=0&&(still||age<next))return
  const dt=last<0?0:Math.max(0,age-last)
  const distance=Math.hypot(dx,dy)
  if(reveal>0&&!still){
   // Show the side, deck and nose at full size before locking onto the pilot.
   const t=Math.max(0,1-reveal/1.24),s=t*t*(3-2*t)
   pose.yaw=-1.38+2.12*s
   pose.tilt=.14+.55*Math.sin(Math.PI*s)
   pose.bank=-.62+1.03*s
  }else if(distance>.5){
   const heading=dx/distance
   const angle=charging?1.26:.93+.13*Math.sin(age*2.3)
   const turn=Math.asin(Math.sin(angle)*heading)
   const pitch=Math.atan2(Math.sin(angle)*dy,Math.cos(angle)*distance)
   const roll=Math.max(-.94,Math.min(.94,(turn-pose.yaw)*.52+(probe?.35:.69)*heading+.19*Math.sin(age*2)))
   const k=1-Math.exp(-dt*(charging?10:6))
   pose.yaw+=(turn-pose.yaw)*k
   pose.tilt+=(pitch-pose.tilt)*k
   pose.bank+=(roll-pose.bank)*k
  }
  const start=performance.now()
  draw(pose.yaw,pose.tilt,pose.bank)
  cost+=.2*(Math.min(30,performance.now()-start)-cost)
  last=age
  next=age+1/(cost>7?15:cost>3?24:40)
 }
 return {canvas,paint,pose,key,scale:probe?1.5:1.19}
}

function bossRadius(b){
 const unit=Math.min(small?49:76,W*.13,(bottomEdge-topEdge)*.16)
 return unit*(b.final?1.56:1+b.index*.055)
}
function damagePilot(){
 if(invulnerable>0||health<=0)return
 health--;hitGlow=.38;invulnerable=1.45;updateHud()
 spark(P.x,P.y,'#75ecff',22,195)
 if(!health)suspend(true)
}
function defeatBoss(b){
 releaseConversion()
 const bonus=b.final?3000:500+100*b.index
 stats.bosses++;stats.bossPoints+=bonus;score+=bonus
 stats.streak=Math.max(stats.streak,++streak)
 if(streak>=12)unlock('hot-streak')
 bolts.length=0
 spark(b.x,b.y,b.tint,42,260);spark(b.x,b.y,'#fff',20,145)
 tags.push({x:b.x,y:b.y,t:1.45,text:'+'+bonus})
 delete ui.dataset.boss
 stageNo.removeAttribute('aria-label')
 updateHud()
}
const ease=t=>{t=limit(t,0,1);return t*t*(3-2*t)}
function moveBoss(b,dt){
 if(b.art.loading)return
 if(b.art.failed||!b.art.model){
  suspend()
  find('.ivPanel h2').textContent='Hangar offline'
  find('.ivPanel p').textContent='Could not load '+b.name+'. Resume to retry.'
  return
 }
 b.age+=dt
 const span=bottomEdge-topEdge,r=b.r
 const mid=topEdge+Math.min(span*.48,Math.max(r+52,span*.25))
 const stageY=topEdge+span*.405
 const displaySize=Math.min(W*(b.final?.74:.58),span*(b.final?.56:.48),b.final?460:350)
 if(b.age<b.arrival){
  if(b.final){
   const rise=ease(b.age/b.arrival)
   b.size=r*2.8+(displaySize-r*2.8)*rise
   b.x=W*.5
   b.y=topEdge-r*2+(stageY-topEdge+r*2)*rise
  }else{
   const progress=ease((b.age-.18)/(b.arrival-.18))
   const arc=reduced?0:Math.sin(progress*Math.PI)
   b.x=b.origin.x+(W*.5-b.origin.x)*progress
   b.y=b.origin.y+(stageY-b.origin.y)*progress-arc*Math.min(64,span*.09)
   b.size=b.origin.size+(displaySize-b.origin.size)*progress+arc*r*.35
  }
  return
 }
 if(b.intro===Infinity){
  b.x=W/2;b.y=stageY;b.size=displaySize
  b.duration=reduced?.5:3.9
  b.intro=b.arrival+b.duration+(reduced?.85:1.24)
 }
 if(b.age<b.intro){
  const settle=ease((b.age-b.arrival-b.duration)/(b.intro-b.arrival-b.duration))
  bossStage(b.age<b.arrival+b.duration?'transform':'engage')
  b.x=W/2;b.y=stageY+(mid-stageY)*settle
  b.size=displaySize+(r*1.84-displaySize)*settle
  return
 }
 bossStage('combat')
 const t=b.age-b.intro
 b.size=r*1.84
 const range=Math.max(0,Math.min(W*.29,W/2-r-8))
 if(b.final){
  b.x=W/2+range*Math.sin(t*.82)
  b.y=mid+span*.08*Math.sin(t*1.64)
  // Alternate a radial burst with a fan aimed at the pilot's previous position.
  const enraged=b.hp<=b.maxHp/2
  b.lastVolley+=dt
  if(!b.aims.length&&b.lastVolley>(enraged?.85:1.3)){
   b.cycle++
   const radial=b.cycle%2===0,n=radial?(enraged?12:9):(enraged?5:3)
   const start=radial?b.cycle*.39:Math.atan2(P.y-b.y,P.x-b.x)
   b.aims=Array.from({length:n},(_,i)=>start+(radial?i*tau/n:(i-(n-1)/2)*.27))
   b.warning=.66
  }
  if(b.aims.length&&(b.warning-=dt)<=0){
   const speed=(small?114:166)*(enraged?1.14:1)
   for(const angle of b.aims){
    const d=polar(angle)
    if(bolts.length<42)bolts.push({x:b.x+d.x*r*.88,y:b.y+d.y*r*.88,vx:d.x*speed,vy:d.y*speed,life:7})
   }
   b.aims=[];b.lastVolley=0
  }
  return
 }
 const period=4.7-b.index*.23,cycle=Math.floor(t/period),at=t-cycle*period
 const roam=period-2.35,local=Math.min(at,roam)
 const side=(cycle+b.index)%2?1:-1
 const x=W/2+side*range*Math.sin(local/roam*Math.PI*.74)
 const y=mid+span*.08*Math.sin(local/roam*Math.PI*(b.index%2+1))
 if(cycle!==b.cycle){b.cycle=cycle;b.contacted=false;b.target=null}
 b.charging=false
 b.x=x;b.y=y
 if(at<roam)return
 if(!b.target)b.target={u:P.x/W,v:(P.y-topEdge)/span}
 const dash=at-roam-.92
 if(dash<0)return
 const out=ease(dash/.59),back=ease((dash-.70)/.73)
 b.charging=dash<.72
 if(!b.charging)b.contacted=true
 b.x=(x+(b.target.u*W-x)*out)*(1-back)+W*.5*back
 b.y=(y+(topEdge+b.target.v*span-y)*out)*(1-back)+mid*back
}
function moveBolts(dt){
 for(let i=bolts.length-1;i>=0;i--){
  const p=bolts[i]
  p.x+=p.vx*dt;p.y+=p.vy*dt;p.life-=dt
  if(p.life<=0||p.x<0||p.x>W||p.y<topEdge||p.y>bottomEdge){bolts.splice(i,1);continue}
  if(Math.hypot(p.x-P.x,p.y-P.y)<pilotCore()+5){
   bolts.splice(i,1);damagePilot()
   if(!health)return
  }
 }
}
function paintBolts(){
 for(const p of bolts){
  line(p.x,p.y,p.x-p.vx*.09,p.y-p.vy*.09,'#ff184e85',7)
  ring(p.x,p.y,5,'#ff3864',3)
  ctx.fillStyle='#fff3ac';ctx.fillRect(p.x-2,p.y-2,4,4)
 }
}
function paintBoss(b){
 const {x,y,tint,age}=b,r=b.size/1.84
 ctx.save()
 if(b.final&&age<b.intro){
  const gloom=Math.min(1,age*1.5,Math.max(0,b.intro-age))
  const light=ctx.createRadialGradient(W/2,topEdge,0,W/2,topEdge,Math.max(W*.65,H*.72))
  light.addColorStop(0,'#a4083b99');light.addColorStop(.55,'#36061568');light.addColorStop(1,'#020009b8')
  ctx.globalAlpha=gloom;ctx.fillStyle=light;ctx.fillRect(0,0,W,H);ctx.globalAlpha=1
 }
 if(b.target&&!b.charging&&!b.contacted){
  const tx=b.target.u*W,ty=topEdge+b.target.v*(bottomEdge-topEdge)
  ctx.setLineDash([7,7]);line(x,y,tx,ty,'#ff527f',1.6);ctx.setLineDash([])
  ring(tx,ty,r*chargeCore,'#ff527f',2)
  ring(tx,ty,7,'#ffd5e0',1.5)
 }
 for(const angle of b.aims){
  const d=polar(angle)
  line(x+d.x*r*.87,y+d.y*r*.87,x+d.x*(r+32),y+d.y*(r+32),'#ffb178',2.5)
 }
 ctx.save()
 ctx.translate(x,y)
 if(!b.final)ctx.globalAlpha=ease(age/.58)
 const glow=ctx.createRadialGradient(0,0,r*.42,0,0,r*1.38)
 glow.addColorStop(0,tint+'68');glow.addColorStop(1,tint+'00')
 ctx.fillStyle=glow;ctx.fillRect(-r*1.4,-r*1.4,r*2.8,r*2.8)
 const hit=elapsed-b.lastHit<.085
 for(let i=0;i<4;i++){
  const start=i*tau/4+(reduced?0:age*.37)
  ring(0,0,r,hit?'white':tint,b.final?3:2,start,start+.82)
  ring(0,0,r+5,tint+'77',1,start+.25,start+1)
 }
 ctx.globalAlpha=b.final?.34+.66*ease((age-.85)/1.9):.32+.68*ease(age/.65)
 drawBossHull(b)
 ctx.restore()
 ctx.restore()
}
function bossCaption(b){
 const {age,tint}=b,entering=age<b.intro,hit=elapsed-b.lastHit<.085
 ctx.save()
 const mid=W/2,w=Math.min(W-34,b.final?440:342)
 const label=b.name.toUpperCase()
 if(entering){
  const introY=topEdge+(bottomEdge-topEdge)*.82
  const size=Math.min(small?31:46,(bottomEdge-topEdge)*.115)
  ctx.globalAlpha=Math.min(1,(b.intro-age)*4,ease((age-(b.final?1.1:.68))/.32))
  const fade=ctx.createLinearGradient(0,0,W,0)
  fade.addColorStop(0,'#05041100');fade.addColorStop(.27,'#050411ec');fade.addColorStop(.73,'#050411ec');fade.addColorStop(1,'#05041100')
  ctx.fillStyle=fade;ctx.fillRect(0,introY-size,W,2*size)
  text(b.final?'FINAL BOSS':'BOSS  /  0'+wave,mid,introY-size*.56,tint,'bold 13px CecMono,monospace')
  ctx.shadowBlur=14;ctx.shadowColor=tint
  text(label,mid,introY+size*.28,'white','bold '+size+'px Flight,Impact,sans-serif')
  if(b.duration){
   const progress=limit((age-b.arrival)/b.duration,0,1)
   line(mid-w*.4,introY+size*.89,mid+w*.4,introY+size*.89,'#444565',2)
   line(mid-w*.4,introY+size*.89,mid+w*(progress-.5)*.8,introY+size*.89,tint,2)
  }
 }else{
  const row=topEdge+17
  ctx.fillStyle='#060617dc';ctx.fillRect(mid-w/2-6,topEdge,w+12,37)
  text(label+'   '+b.hp+' / '+b.maxHp,mid,row,'#fff','bold 14px CecMono,monospace')
  const cell=w/b.maxHp
  for(let i=0;i<b.maxHp;i++){
   ctx.fillStyle=i<b.hp?(hit?'#fff':tint):'#403854'
   ctx.fillRect(mid-w/2+cell*i,row+12,Math.max(1,cell-2),5)
  }
 }
 ctx.restore()
}

 function spawn(){
  const part=phase==='site'?takePart():null
  const facet=phase==='shards'?nextFacet():null
  const logo=phase==='errors'&&spawnIndex%3===0
  // The second half previews the next wave's armor. Never shrink at a wave boundary.
  const level=logo?Math.min(8,phaseWave-1+Number(spawnIndex>=6)):0
  const hp=logo?2+level:1
  const r=logo?Math.min((small?35:49)+level*(small?4:7),W*.17,(bottomEdge-topEdge)*.19):
   facet?(small?23:34):part?limit(Math.min(part.w,part.h)*part.scale*.42,13,small?32:52):(small?26:37)*rand(.9,1.12)
  const side=spawnIndex===0?0:Math.floor(rand(0,4))
  let x=side===1?W-r:side===3?r:rand(r,W-r),y=side===0?topEdge+r:side===2?bottomEdge-r:rand(topEdge+r,bottomEdge-r)
  if(Math.hypot(P.x-x,P.y-y)<Math.min(185,W*.4)){x=P.x>W/2?r:W-r;y=P.y>H/2?topEdge+r:bottomEdge-r}
  if(part){x=part.x;y=part.y}
  let targetScale=1
  if(facet){
   x=facet.u*W;y=facet.v*H
   const reach=Math.max(...facet.points.map(([u,v])=>Math.hypot(u*W-x,v*H-y)))
   targetScale=Math.min(1,r*1.3/reach)
  }
  const near=Math.hypot(P.x-x,P.y-y)<Math.min(135,W*.32)
  const a=Math.atan2(P.y-y,P.x-x)+(near?Math.PI:spawnIndex?rand(-.23,.23):0)
  const v=((small?54:77)+Math.min(86,phaseWave*8+(phase==='errors'?24:0)))*(logo?.72:1)
  rocks.push({x,y,r,v,logo,facet,targetScale,near,hp,maxHp:hp,lastHit:-1,vx:Math.cos(a)*v,vy:Math.sin(a)*v,age:0,angle:0,spin:part?rand(-.33,.33):rand(-.8,.8),
   part,fragment:0,variant:Math.floor(rand(0,3)),seed:rand(0,tau)})
  spawnIndex++;remaining--
  spawnWait=facet?.69:part?Math.max(.84,1.46-phaseWave*.09):Math.max(.55,1.25-phaseWave*.09)+(hp-1)*.16
 }
 function split(a){
  stats.streak=Math.max(stats.streak,++streak)
  if(a.fragment||a.facet){if(++stats.fragments>=25)unlock('shard-hunter')}
  else if(a.part){if(++stats.parts>=3)unlock('site-salvage')}
  else{stats.errors++;unlock('first-fault')}
  if(streak>=12)unlock('hot-streak')
  const val=a.fragment||a.facet?65:a.part?150:100
  score+=val;updateHud()
  spark(a.x,a.y,a.part?'#ffab50':'#ff287e',a.fragment?8:18)
  tags.push({x:a.x,y:a.y-a.r,t:.6,text:'+'+val})
  if(a.fragment||a.facet)return
  const dir=Math.atan2(a.vy,a.vx)
  for(const side of [-1,1]){
   const b=dir+side*1.08
   const part=a.part&&breakPiece(a,side)
   const offset=part?part.w*part.startScale*.25*side:0
   rocks.push({...a,part,logo:false,hp:1,maxHp:1,x:a.x+Math.cos(a.angle)*offset,y:a.y+Math.sin(a.angle)*offset,r:Math.min(a.r*.55,small?21:32),fragment:side,age:0,v:a.v*1.3,vx:Math.cos(b)*a.v*1.85,vy:Math.sin(b)*a.v*1.85,spin:side*2.6,angle:a.angle})
  }
 }
 function blast(){
  if(shots.length>=4||rocks[0]?.boss&&rocks[0].age<rocks[0].intro)return
  stats.shots++
  const d=polar(P.aim),v=limit(Math.max(W,bottomEdge-topEdge)*.96,small?610:870,1500)
  // Momentum at launch stays with the round, even after turning or braking.
  const offset=radius*.9
  const vx=P.vx+d.x*v,vy=P.vy+d.y*v
  shots.push({x:wrapAxis(P.x+d.x*offset,0,W),y:wrapAxis(P.y+d.y*offset,topEdge,bottomEdge),
   vx,vy,life:.94})
  nextShot=.16
 }
 const wrapAxis=(v,start,end)=>v<start?v+end-start:v>=end?v-end+start:v
 function shotHit(s,dt){
  const span=bottomEdge-topEdge
  // Sweep only the short distance travelled this step. Test the nearest
  // copy of each target so a wrap can never hit something in mid-screen.
  let first=-1,earliest=Infinity
  for(let j=0;j<rocks.length;j++){
   const a=rocks[j]
   let x=s.x,y=s.y
   if(x-a.x>W/2)x-=W
   else if(a.x-x>W/2)x+=W
   if(y-a.y>span/2)y-=span
   else if(a.y-y>span/2)y+=span
   const t=contact(a,x-a.x,y-a.y,s.vx*dt,s.vy*dt,true)
   if(t<earliest){first=j;earliest=t}
  }
  return first
 }
 // Keyboard flight keeps its momentum and separate turn, thrust and brake controls.
 function keyboardFlight(dt,maxSpeed){
  const left=keys.has('arrowleft')||keys.has('a'),right=keys.has('arrowright')||keys.has('d')
  const turn=Number(right)-Number(left)
  P.aim=(P.aim+turn*4.05*dt)%tau
  if(keys.has('arrowdown')||keys.has('s')){
   // Reduce drift along its own vector even if the pilot turns while braking.
   P.thrust=0
   const speed=Math.hypot(P.vx,P.vy)
   const remaining=speed?Math.max(0,1-maxSpeed*dt/(.7*speed)):0
   P.vx*=remaining;P.vy*=remaining
  }else{
   P.thrust=keys.has('arrowup')||keys.has('w')?(keys.has('shift')?2:1):0
   const impulse=P.thrust*(small?220:325)*dt
   P.vx+=Math.cos(P.aim)*impulse
   P.vy+=Math.sin(P.aim)*impulse
   const scale=Math.max(1,Math.hypot(P.vx,P.vy)/maxSpeed)
   P.vx/=scale;P.vy/=scale
  }
 }
 function pilotStep(dt){
  const maxSpeed=(small?250:365)*(keys.has('shift')?2:1)
  if(stickId!=null&&(joyX||joyY)){
   // Aim immediately, then steer the existing momentum into the thumb's direction.
   const speed=maxSpeed*(boostId!=null?1.5:1)
   const blend=1-Math.exp(-dt/.045)
   P.vx+=(joyX*speed-P.vx)*blend
   P.vy+=(joyY*speed-P.vy)*blend
   P.thrust=boostId!=null?2:1
  }else keyboardFlight(dt,maxSpeed)
  P.x=wrapAxis(P.x+P.vx*dt,0,W)
  P.y=wrapAxis(P.y+P.vy*dt,topEdge,bottomEdge)
 }
 function step(dt){

  if(awardClock>0&&(awardClock-=dt)<=0)find('.ivAward').hidden=true
  elapsed+=dt;invulnerable-=dt;hitGlow-=dt;nextShot-=dt;bannerTime-=dt
  if(remaining>0&&(spawnWait-=dt)<=0&&rocks.length<(phase==='shards'?7:15))spawn()
  pilotStep(dt)
  for(const a of rocks){
   if(a.boss){moveBoss(a,dt);continue}
   const tx=P.x-a.x,ty=P.y-a.y,d=Math.hypot(tx,ty)||1
   a.age+=dt;a.angle+=reduced?0:dt*a.spin
   if(a.age>(a.near?1.15:a.fragment?.32:.38)){
    const pull=1-Math.exp(-dt*(a.fragment?1.45:1.9))
    a.vx+=(tx/d*a.v-a.vx)*pull;a.vy+=(ty/d*a.v-a.vy)*pull
   }
   const k=a.fragment?1:limit((a.age-.14)*2.6,0,1)
   a.x+=a.vx*dt*k;a.y+=a.vy*dt*k
   if(a.age>.45&&(!a.part||a.fragment||a.age>1)){
    if(a.x<a.r||a.x>W-a.r)a.vx=(a.x<a.r?1:-1)*Math.abs(a.vx)
    if(a.y<topEdge+a.r||a.y>bottomEdge-a.r)a.vy=(a.y<topEdge+a.r?1:-1)*Math.abs(a.vy)
    a.x=limit(a.x,a.r,W-a.r);a.y=limit(a.y,topEdge+a.r,bottomEdge-a.r)
   }
  }
  if(nextShot<=0&&(keys.has(' ')||fireId!==null||triggerId!==null))blast()
  for(let i=shots.length-1;i>=0;i--){
   const s=shots[i],travel=Math.min(s.life,dt),j=shotHit(s,travel)
   s.x=wrapAxis(s.x+s.vx*travel,0,W);s.y=wrapAxis(s.y+s.vy*travel,topEdge,bottomEdge)
   s.life-=dt
   if(j>=0){
    const hit=rocks[j]
    if(--hit.hp>0){
     stats.armorHits++;hit.lastHit=elapsed
     spark(s.x,s.y,'#ff5577',7,110)
    }else{
     rocks.splice(j,1)
     if(hit.boss)defeatBoss(hit)
     else{split(hit);hit.part?.node.remove()}
    }
   }
   if(j>=0||s.life<=0){
    if(j<0)streak=0
    shots.splice(i,1)
   }
  }
  for(let i=rocks.length-1;i>=0;i--){
   const a=rocks[i]
   if(invulnerable>0||a.age<(a.near?1.1:a.facet?.74:a.part?.98:.22))continue
   if(contact(a,P.x-a.x,P.y-a.y,0,0,false)!==0)continue
   if(a.boss){
    if(!a.charging||a.contacted)continue
    a.contacted=true
   }else{a.part?.node.remove();rocks.splice(i,1)}
   damagePilot()
   if(!health)return
  }
  moveBolts(dt)
  if(!health)return
  for(const group of [sparks,tags])for(let i=group.length-1;i>=0;i--){
   const a=group[i];a.t-=dt
   if(a.t<=0){group.splice(i,1);continue}
   a.x+=(a.vx||0)*dt;a.y+=(a.vy??-48)*dt
  }
  if(!remaining&&!rocks.length){
   if(bossPending){enterBoss();return}
   if(!intermission){
    if(shieldStart===health)unlock('perfect-wave')
    if(wave<=6)health=Math.min(3,health+1)
    updateHud()
    intermission=1.9;banner=phase==='final'?'TITAN DOWN':'WAVE CLEAR';bannerTime=1.55
   }
   if((intermission-=dt)<=0)waveStart()
  }
 }
 function line(x,y,u,v,color,width=1){
  ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke()
 }
 function ring(x,y,r,color,width=1,from=0,to=tau){
  ctx.beginPath();ctx.arc(x,y,r,from,to);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke()
 }
 function polygon(list){
  ctx.beginPath()
  for(let i=0;i<list.length;i+=2)ctx.lineTo(list[i],list[i+1])
  ctx.closePath()
 }
 function text(str,x,y,color,font){
  ctx.fillStyle=color;ctx.font=font;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(str,x,y)
 }
 function rockArt(a){
  if(a.boss)return paintBoss(a)
  if(a.facet)return drawFacet(a)
  if(a.logo)return paintLogo(a)
  if(a.part)return flyPiece(a)
  ctx.save()
  ctx.translate(a.x,a.y)
  const progress=limit(a.age/.42,0,1),shard=a.fragment
  const tone='#ff247a'
  if(!shard&&progress<1){
   const pulse=a.r*(1.9-.68*progress)
   ring(0,0,pulse,tone+'98',1.5)
   for(let n=0;n<4;n++){
    const ang=n*tau/4+.5
    ring(0,0,pulse+3,tone,2,ang,ang+.42)
   }
  }
  const scale=(a.r/36)*(shard?1.38:1)
  ctx.scale(scale,scale);ctx.rotate(a.angle)
  const r=shard>0?1:-1
  if(shard)ctx.translate(-r*17,0)
  const outline=shard?[0,-30,25*r,-31,38*r,-15,35*r,18,20*r,30,0,31,7,11,-5,-2,6,-14]:
   [-37,-19,-21,-32,22,-32,38,-17,38,20,24,32,-28,32,-38,20]
  polygon(outline)
  ctx.fillStyle='#420923'
  ctx.shadowBlur=small?9:17;ctx.shadowColor=tone;ctx.fill();ctx.shadowBlur=0
  ctx.save();ctx.clip()
  ctx.fillStyle='#290c21';ctx.fillRect(-40,-36,80,72)
  {
   ctx.fillStyle='#db105b';ctx.fillRect(-40,-33,80,16)
   text('ERR_'+['404','500','0xE'][a.variant],-7,-24,'#fff4f4','bold 10px monospace')
   line(21,-28,28,-21,'white',1.7);line(28,-28,21,-21,'white',1.7)
   for(let y=-14;y<32;y+=5)line(-38,y,38,y,'#ff76aa15')
   if(a.variant===1){
    line(-11,-5,11,17,'#ff376f',7);line(11,-5,-11,17,'#ff376f',7)
    line(-11,-5,11,17,'#fff',2);line(11,-5,-11,17,'#fff',2)
   }else{
    polygon([0,-12,20,21,-20,21]);ctx.fillStyle='#ff2a66';ctx.fill()
    ctx.strokeStyle='#ffbaba';ctx.lineWidth=1.5;ctx.stroke()
    line(0,-2,0,9,'white',4);line(0,12,0,16,'white',4)
   }
   line(-32,10,-24,10,'#ff598c',2);line(19,0,30,0,'#fc4176',1)
  }
  ctx.restore()
  polygon(outline);ctx.lineWidth=2.4;ctx.strokeStyle=tone;ctx.stroke()
  ctx.scale(.93,.93);polygon(outline);ctx.lineWidth=.9;ctx.strokeStyle='#ffeadabf';ctx.stroke()
  ctx.restore()
 }
 function pellet(color){
  const sprite=document.createElement('canvas')
  sprite.width=sprite.height=40
  const pen=sprite.getContext('2d')
  const light=pen.createRadialGradient(20,20,0,20,20,20)
  light.addColorStop(0,'#fff');light.addColorStop(.21,'#fff');light.addColorStop(.34,color)
  light.addColorStop(.55,color+'70');light.addColorStop(1,color+'00')
  pen.fillStyle=light;pen.fillRect(0,0,40,40)
  return sprite
 }
 const pulse=pellet('#41dcff')
 function paint(){
  if(ended||closed)return
  paintFaults()
  drawPilot()
  ctx.clearRect(0,0,W,H)
  if(phase==='site'||phase==='final')for(const [u,v,s] of stars){
   ctx.fillStyle=s>1.3?'#bdecff85':'#9498e174'
   ctx.fillRect(u*W,(v*H+(reduced?0:elapsed*s*6))%H,s,s)
  }

  for(const a of rocks)rockArt(a)
  paintBolts()
  for(const p of sparks){
   ctx.globalAlpha=Math.min(1,p.t*4)
   line(p.x,p.y,p.x-p.vx*.046,p.y-p.vy*.046,p.color,2)
  }
  ctx.globalAlpha=1
  // Clip the two halves of an edge crossing to the playable area.
  const span=bottomEdge-topEdge,reach=radius*3.5
  const offsetX=P.x<reach?W:P.x>W-reach?-W:0
  const offsetY=P.y<topEdge+reach?span:P.y>bottomEdge-reach?-span:0
  ctx.save()
  ctx.beginPath();ctx.rect(0,topEdge,W,span);ctx.clip()
  for(const s of shots){
   const r=small?9:11
   ctx.globalAlpha=limit(s.life*10,0,1)
   ctx.drawImage(pulse,s.x-r,s.y-r,r*2,r*2)
  }
  ctx.globalAlpha=1
  paintPilot(P.x,P.y)
  if(offsetX)paintPilot(P.x+offsetX,P.y)
  if(offsetY)paintPilot(P.x,P.y+offsetY)
  if(offsetX&&offsetY)paintPilot(P.x+offsetX,P.y+offsetY)
  ctx.restore()
  for(const n of tags){
   ctx.globalAlpha=Math.min(1,n.t*4)
   text(n.text,n.x,n.y,'#aeffff','bold 16px CecMono,monospace')
  }
  ctx.globalAlpha=1
  if(hitGlow>0){
   ctx.globalAlpha=hitGlow*1.9;ctx.strokeStyle='#ff165e';ctx.lineWidth=12;ctx.strokeRect(0,0,W,H);ctx.globalAlpha=1
  }
  if(rocks[0]?.boss)bossCaption(rocks[0])
  if(bannerTime>0){
   const y=topEdge+(bottomEdge-topEdge)*.26
   const start=wave===1&&!intermission
   ctx.save();ctx.globalAlpha=Math.min(1,bannerTime*3)
   ctx.shadowColor='#ff147a';ctx.shadowBlur=18
   text(banner,W/2,y,'#fff', '700 '+(small?32:52)+'px Flight,Impact,sans-serif')
   ctx.shadowBlur=0
   if(start)text(pad.offsetWidth?'DRAG TO STEER  /  RELEASE TO DRIFT':'← → TURN   /   ↑ THRUST   /   ↓ BRAKE   /   SPACE FIRE',W/2,y+(small?32:46),'#9ff3ff','bold '+(small?12:15)+'px CecMono,monospace')
   ctx.restore()
  }
 }
 function paintPilot(x,y){
  ctx.save();ctx.translate(x,y)
  ctx.save();ctx.rotate(P.aim);ctx.scale(radius/23,radius/23)
  ctx.shadowColor='#08cfff';ctx.shadowBlur=9
  polygon([57,0,39,-10,43,0,39,10])
  ctx.fillStyle='#62eeff';ctx.fill()
  line(45,0,53,0,'white',2)
  if(P.thrust){
   const tail=38+P.thrust*(28+(reduced?0:5*Math.sin(38*elapsed)))
   polygon([-23,-9,-tail,0,-23,9])
   ctx.fillStyle=P.thrust>1?'#ffcb32':'#11bfff';ctx.fill()
   polygon([-24,-5,-tail*.81,0,-24,5])
   ctx.fillStyle='#eeffff';ctx.fill()
  }
  ctx.restore()
  if(invulnerable>0){
   const rad=radius*1.5
   ring(0,0,rad,'#8aefff93',2)
   for(let j=0;j<3;j++)ring(0,0,rad+4,'#56e7ff',2,j*tau/3+elapsed,j*tau/3+.75+elapsed)
  }

  const size=radius*(asset.id==='probe'?4.05:3.12)
  ctx.drawImage(model,-size/2,-size/2,size,size)
  ctx.restore()
 }
 let lastPose=null,nextPose=0
 function drawPilot(){
  if(lastPose!==null&&(Math.abs(lastPose-P.aim)<.002||elapsed<nextPose))return
  const dx=Math.cos(P.aim),dy=Math.sin(P.aim)
  draw(Math.asin(.92*dx),Math.atan2(.92*dy,.392),.32*dx)
  lastPose=P.aim;nextPose=elapsed+1/40
 }
 function tick(t){
  try{frame(t)}catch(error){quit();throw error}
 }
 function frame(t){
  if(closed||paused||ended)return
  if(!store.isConnected||!ui.isConnected)return quit()
  let dt=Math.min(.065,(t-prev)/1000)
  // On very high refresh panels, render every other refresh. Accumulate
  // the skipped interval so inputs, physics and shot lifetimes stay in sync.
  if(dt<.00565){loop=requestAnimationFrame(tick);return}
  prev=t
  while(dt>0&&health>0&&!paused){
   const delta=Math.min(dt,1/90)
   step(delta);dt-=delta
  }
  paint()
  if(!paused&&!ended)loop=requestAnimationFrame(tick)
 }
 function key(e){
  if(e.ctrlKey||e.metaKey||e.altKey||e.isComposing)return
  const k=e.key.toLowerCase(),button=e.composedPath()[0]?.closest?.('button')
  if(!['arrowleft','arrowright','arrowup','arrowdown','w','a','s','d',' ','escape','p','enter','shift'].includes(k))return
  if(e.repeat&&(k===' '||k==='enter')){e.preventDefault();return}
  if((k==='enter'||k===' ')&&button&&(paused||ended||button.matches(':focus-visible')))return
  e.preventDefault();e.stopImmediatePropagation()
  if(e.type==='keyup'){keys.delete(k);return}
  if(e.repeat)return
  if(k==='escape')return quit()
  if(!ended&&k==='p')return paused?play():suspend()
  if(ended||paused)return
  keys.add(k)
  if(k===' '&&nextShot<=0)blast()
 }
 function moveStick(e){
  if(e.pointerId!==stickId)return
  const r=stick.getBoundingClientRect(),x=e.clientX-r.left-r.width/2,y=e.clientY-r.top-r.height/2
  const distance=Math.hypot(x,y),reach=r.width*.32
  // A circular dead zone stops center jitter and preserves the angle of shallow turns.
  const amount=limit((distance-5)/(reach-5),0,1)
  joyX=amount*x/(distance||1);joyY=amount*y/(distance||1)
  if(amount)P.aim=Math.atan2(y,x)
  stick.firstElementChild.style.transform='translate('+joyX*reach+'px,'+joyY*reach+'px)'
 }
 function releaseStick(){
  if(stickId==null)return
  // Releasing the joystick cuts thrust, not velocity. Wrap and coast as on desktop.
  stickId=null;joyX=joyY=P.thrust=0
  stick.firstElementChild.style.transform=''
 }

 function bindPad(el,start,move,finish){
  on(el,'pointerdown',e=>{
   if(e.button||paused||ended)return
   e.preventDefault();el.setPointerCapture(e.pointerId);start(e)
  })
  on(el,'pointermove',e=>{if(el.hasPointerCapture(e.pointerId))move(e)})
  on(el,'lostpointercapture',finish)
  on(el,'pointercancel',finish)
  on(el,'pointerup',finish)
 }
 bindPad(stick,e=>{
  if(stickId!=null)return
  stickId=e.pointerId;moveStick(e)
 },moveStick,e=>{
  if(stickId===e.pointerId)releaseStick()
 })
 bindPad(fireBtn,e=>{fireId=e.pointerId;fireBtn.classList.add('down');if(nextShot<=0)blast()},()=>{},e=>{
  if(fireId===e.pointerId){fireId=null;fireBtn.classList.remove('down')}
 })
 bindPad(boostBtn,e=>{boostId=e.pointerId;boostBtn.classList.add('down')},()=>{},e=>{
  if(boostId===e.pointerId){boostId=null;boostBtn.classList.remove('down')}
 })
 bindPad(canvas,e=>{triggerId=e.pointerId;if(nextShot<=0)blast()},()=>{},e=>{if(triggerId===e.pointerId)triggerId=null})
 on(window,'keydown',key,{capture:true});on(window,'keyup',key,{capture:true})
 on(window,'blur',()=>suspend())
 on(window,'pagehide',quit)
 on(document,'visibilitychange',()=>{if(document.hidden)suspend()})
 on(window,'resize',layout)
 on(ui,'cancel',e=>{e.preventDefault();quit()})
 on(ui,'close',quit)
 on(find('.ivTools button'),'click',()=>suspend())
 on(find('.ivTools button:last-child'),'click',quit)
 on(find('.ivActions button:last-child'),'click',quit)
 on(resume,'click',()=>ended?reset():play())

 on(signal,'abort',quit)
 on(ui,'wheel',e=>{if(!e.target.closest('.ivPanel'))e.preventDefault()},{passive:false})
 shadow.append(ui)
 document.documentElement.append(shell)
 try{ui.showModal();layout();reset()}catch(err){quit();throw err}
}
