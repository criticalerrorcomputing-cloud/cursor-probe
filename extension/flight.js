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
    medal.hidden = panel.hidden = true;
    root.append(hud);
    const position = positionHud(hud, meter, cards, saved, storage);

    let flown = initial || 0, rank = pilotRank({distance:flown});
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
      advance, position, grip,
      sync(distance) {
        if (distance > flown) advance(distance-flown);
      },
      announce({unlocked, levelUp}) {
        if (levelUp) celebrate(levelUp);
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
      .level-bar { width:min(204px,calc(100vw - 30px)); padding:7px 10px 8px 31px }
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
    const storage = globalThis.chrome?.storage;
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
    const hud = createFlightHud(root, (options.totals || flightBook.totals).distance, signal, reduced,
      storage ? options.hudPosition : previewPosition, storage);
    const keys = new Set();
    let arrowsOnly = options.arrowsOnly === true;
    let leftShift = false, spaceCaptured = false, firing = false, nextShot = 0;
    let x = innerWidth/2, y = innerHeight/2, mouseUntil = 0;
    // x/y steer the ship. In Explore the sight has its own mouse position.
    let cursorX = x, cursorY = y, grab = null, dropClick = null;
    const sight = mouseSight(signal);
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
    async function save() {
      if (!Object.keys(delta).length) return;
      const batch = delta;
      delta = {};
      lastSave = performance.now();
      try {
        const result = await flightBook.credit(batch);
        if (!result || signal.aborted || document.hidden) return;
        hud.announce(result);
      } catch {
        // Reloading an unpacked extension can invalidate the old tab's port.
      }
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
      if (!host.isConnected) return stop();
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
        const grip = grab?.hudTarget ? "grabbing" :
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
