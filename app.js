/*!
 * web/app.js — The browser View of the MVC (graphical-interface bonus).
 *
 * It owns the DOM and the canvas only: it never decides a game rule. Each frame
 * it asks the C++ controller (WebGame, running in WebAssembly) to advance one
 * move and then redraws the maze, the snake, the food and the HUD from what the
 * controller reports. The "press <ENTER>" pauses of the terminal version become
 * buttons (and the Enter key) that call game.next().
 *
 * Generated with Claude (AI), as the graphical-interface bonus.
 */
(function () {
  "use strict";

  // Mirrors of the enums in web_game.hpp / common.h.
  const STATE = { IDLE: 0, RUNNING: 1, CRASHED: 2, CLEARED: 3, VICTORY: 4, GAME_OVER: 5 };
  const EVENT = { NONE: 0, ATE: 1, CRASHED: 2, CLEARED: 3, WON: 4, LOST: 5 };
  const CELL = { FREE: 0, WALL: 1, INVISIBLE: 2, SPAWN: 3 };
  const DIR = { UP: 0, DOWN: 1, LEFT: 2, RIGHT: 3 };

  const DEFAULTS = { file: "/assets/levels.dat", lives: 5, food: 10, fps: 8, backtracking: true };
  const FPS_MIN = 1, FPS_MAX = 60;

  let game = null;        // the C++ WebGame instance
  let opts = loadOpts();  // menu choices (kept in localStorage)
  let paused = false;
  const app = document.getElementById("app");

  // ===== Audio ===============================================================
  // Resolves a sound URL: embedded data: URIs in the single-file build
  // (window.SNAZE_ASSETS), otherwise the relative file name.
  function assetUrl(name) {
    return (window.SNAZE_ASSETS && window.SNAZE_ASSETS[name]) || name;
  }

  // Background music: streamed, looped.
  const music = new Audio(assetUrl("menu.mp3"));
  music.loop = true;
  let muted = false;
  try { muted = localStorage.getItem("snaze-muted") === "1"; } catch (e) { /* ignore */ }
  let muteBtn = null;

  // Short effects: Web Audio API — decoded once, played instantly.
  const SFX = { move: "move.mp3", error: "error.mp3", win: "win.mp3", gameover: "gameover.mp3" };
  const sfxBytes = Object.create(null);
  const sfxBuffers = Object.create(null);
  let audioCtx = null;

  Object.keys(SFX).forEach((name) => {
    fetch(assetUrl(SFX[name])).then((r) => r.arrayBuffer())
      .then((bytes) => { sfxBytes[name] = bytes; if (audioCtx) decodeSfx(name); })
      .catch(() => {});
  });
  function decodeSfx(name) {
    if (!audioCtx || !sfxBytes[name] || sfxBuffers[name]) return;
    audioCtx.decodeAudioData(sfxBytes[name].slice(0))
      .then((buf) => { sfxBuffers[name] = buf; }).catch(() => {});
  }
  function ensureAudioCtx() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
      Object.keys(SFX).forEach(decodeSfx);
    }
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  }
  function sfx(name) {
    if (muted) return;
    const ctx = ensureAudioCtx();
    const buf = ctx && sfxBuffers[name];
    if (!buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = (name === "move") ? 0.55 : 0.85;
    src.connect(gain).connect(ctx.destination);
    src.start(0);
  }
  // The music plays on every screen; it is a bit softer while the snake runs.
  function syncMusic() {
    const running = game && game.state() === STATE.RUNNING && screen === "game";
    music.volume = running ? 0.3 : 0.45;
    if (muted) music.pause();
    else music.play().catch(() => {});
    if (muteBtn) muteBtn.textContent = muted ? "🔇" : "🔊";
  }
  function toggleMute() {
    muted = !muted;
    try { localStorage.setItem("snaze-muted", muted ? "1" : "0"); } catch (e) { /* ignore */ }
    syncMusic();
  }
  // Browsers block audio until the first interaction.
  ["pointerdown", "keydown"].forEach((ev) =>
    document.addEventListener(ev, () => { ensureAudioCtx(); syncMusic(); }, { once: true }));

  // ===== Helpers =============================================================
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function button(text, cls, onClick) {
    const b = el("button", cls, text);
    b.type = "button";
    b.addEventListener("click", (ev) => { ev.currentTarget.blur(); onClick(); });
    return b;
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function loadOpts() {
    try {
      const saved = JSON.parse(localStorage.getItem("snaze-opts") || "{}");
      return Object.assign({}, DEFAULTS, saved);
    } catch (e) { return Object.assign({}, DEFAULTS); }
  }
  function saveOpts() {
    try { localStorage.setItem("snaze-opts", JSON.stringify(opts)); } catch (e) { /* ignore */ }
  }
  // Copies an embind vector into a JS array and frees the C++ copy.
  function fromVector(vec) {
    const out = [];
    for (let i = 0; i < vec.size(); i++) out.push(vec.get(i));
    vec.delete();
    return out;
  }
  function fileLabel(path) { return path.replace(/^.*\//, ""); }

  // ===== Bootstrap ===========================================================
  createSnazeModule().then((Module) => {
    game = new Module.WebGame();
    showMenu();
  }).catch((err) => {
    app.innerHTML = '<p class="msg lose">Erro ao iniciar o jogo.</p>';
    console.error(err);
  });

  let screen = "menu";

  function topbar() {
    const top = el("div", "topbar");
    const title = el("h1");
    title.innerHTML = '<span>🐍</span> Snaze';
    muteBtn = button(muted ? "🔇" : "🔊", "mute", toggleMute);
    muteBtn.setAttribute("aria-label", "Ligar/desligar som");
    top.append(title, muteBtn);
    return top;
  }

  // ===== Menu screen =========================================================
  function showMenu(errorText) {
    screen = "menu";
    stopLoop();
    app.innerHTML = "";
    app.append(topbar());

    const card = el("div", "card");
    card.append(el("p", "lead", "A cobra presa no labirinto, guiada por uma IA até a comida."));

    // level file
    const files = fromVector(game.levelFiles());
    const sel = el("select");
    files.forEach((f) => {
      const o = el("option", "", fileLabel(f));
      o.value = f;
      sel.append(o);
    });
    if (files.includes(opts.file)) sel.value = opts.file;
    card.append(field("Níveis", "arquivo de labirintos", sel));

    // numbers
    const lives = numberInput(opts.lives, 1, 99);
    const food = numberInput(opts.food, 1, 999);
    card.append(field("Vidas", "", lives), field("Comida por nível", "", food));

    // speed
    const speed = el("input");
    speed.type = "range"; speed.min = FPS_MIN; speed.max = FPS_MAX; speed.value = opts.fps;
    const speedLabel = el("small", "", opts.fps + " fps");
    speed.addEventListener("input", () => { speedLabel.textContent = speed.value + " fps"; });
    const speedBox = el("div");
    speedBox.append(speed, speedLabel);
    card.append(field("Velocidade", "", speedBox));

    // AI
    let bt = opts.backtracking;
    const btBtn = button("Menor caminho (BFS)", "", () => { bt = true; paintAi(); });
    const rdBtn = button("Aleatória", "", () => { bt = false; paintAi(); });
    function paintAi() {
      btBtn.classList.toggle("on", bt);
      rdBtn.classList.toggle("on", !bt);
    }
    paintAi();
    const seg = el("div", "seg");
    seg.append(btBtn, rdBtn);
    card.append(field("IA", "", seg));

    const msg = el("p", "msg lose", errorText || "");
    const actions = el("div", "actions");
    actions.append(button("Jogar", "primary", start));
    card.append(actions, msg);
    app.append(card);
    app.append(el("p", "hint", "Enter: jogar / continuar · Espaço: pausar · + / −: velocidade · M: som · Esc: menu"));

    function start() {
      opts = {
        file: sel.value,
        lives: clamp(parseInt(lives.value, 10) || DEFAULTS.lives, 1, 99),
        food: clamp(parseInt(food.value, 10) || DEFAULTS.food, 1, 999),
        fps: clamp(parseInt(speed.value, 10) || DEFAULTS.fps, FPS_MIN, FPS_MAX),
        backtracking: bt,
      };
      saveOpts();
      const err = game.setup(opts.file, opts.lives, opts.food, opts.backtracking);
      if (err) { msg.textContent = err; return; }
      showGame();
    }
    menuStart = start;
    syncMusic();
  }
  let menuStart = null;

  function field(label, sub, control) {
    const f = el("div", "field");
    const l = el("label", "", label);
    if (sub) l.append(el("small", "", sub));
    f.append(l, control);
    return f;
  }
  function numberInput(value, min, max) {
    const i = el("input");
    i.type = "number"; i.min = min; i.max = max; i.value = value;
    return i;
  }

  // ===== Game screen =========================================================
  let canvas, ctx, hudEls, overlay, speedLabel, pauseBtn, aiBtn;
  let cellSize = 24, dpr = 1, gridKey = "";

  function showGame() {
    screen = "game";
    paused = false;
    app.innerHTML = "";
    app.append(topbar());

    const hud = el("div", "hud");
    hudEls = {
      level: el("span", "chip"), lives: el("span", "chip hearts"),
      score: el("span", "chip"), food: el("span", "chip"),
    };
    hud.append(hudEls.level, hudEls.lives, hudEls.score, hudEls.food);

    const stage = el("div", "stage");
    canvas = el("canvas");
    ctx = canvas.getContext("2d");
    overlay = el("div", "overlay");
    stage.append(canvas, overlay);

    const controls = el("div", "controls");
    pauseBtn = button("⏸ Pausar", "", togglePause);
    const speed = el("div", "speed");
    speedLabel = el("span");
    speed.append(button("−", "", () => changeSpeed(-1)), speedLabel, button("+", "", () => changeSpeed(+1)));
    aiBtn = button("", "", toggleAi);
    controls.append(pauseBtn, speed, aiBtn, button("Menu", "", () => showMenu()));

    app.append(hud, stage, controls);
    app.append(el("p", "hint", "Enter: continuar · Espaço: pausar · + / −: velocidade · M: som · Esc: menu"));
    if (game.skippedLevels() > 0) {
      app.append(el("p", "msg info", game.skippedLevels() + " nível(is) ignorado(s): não têm exatamente um ponto de partida (&)."));
    }
    gridKey = "";
    updateControls();
    renderAll();
    startLoop();
    syncMusic();
  }

  function togglePause() {
    if (screen !== "game") return;
    paused = !paused;
    updateControls();
    if (overlay) renderOverlay();
  }
  function changeSpeed(delta) {
    const step = opts.fps >= 20 ? 5 : opts.fps >= 10 ? 2 : 1;
    opts.fps = clamp(opts.fps + delta * step, FPS_MIN, FPS_MAX);
    saveOpts();
    updateControls();
  }
  function toggleAi() {
    opts.backtracking = !opts.backtracking;
    game.setBacktracking(opts.backtracking);
    saveOpts();
    updateControls();
  }
  function updateControls() {
    if (pauseBtn) pauseBtn.textContent = paused ? "▶ Continuar" : "⏸ Pausar";
    if (speedLabel) speedLabel.textContent = opts.fps + " fps";
    if (aiBtn) aiBtn.textContent = opts.backtracking ? "IA: menor caminho" : "IA: aleatória";
  }
  function next() {
    const s = game.state();
    if (s === STATE.CRASHED || s === STATE.CLEARED) {
      game.next();
      renderAll();
      syncMusic();
    }
  }
  function playAgain() {
    const err = game.setup(opts.file, opts.lives, opts.food, opts.backtracking);
    if (err) { showMenu(err); return; }
    showGame();
  }

  // ----- game loop: one game.step() every 1000/fps ms -----
  let rafId = 0, lastTime = 0, acc = 0;
  function startLoop() {
    stopLoop();
    lastTime = performance.now();
    acc = 0;
    rafId = requestAnimationFrame(frame);
  }
  function stopLoop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }
  function frame(now) {
    rafId = requestAnimationFrame(frame);
    const dt = Math.min(now - lastTime, 250);
    lastTime = now;
    if (!paused && game.state() === STATE.RUNNING) {
      acc += dt;
      const period = 1000 / opts.fps;
      let steps = 0;
      while (acc >= period && steps < 4 && game.state() === STATE.RUNNING) {
        acc -= period;
        game.step();
        steps++;
        onEvent(game.lastEvent());
      }
      if (game.state() !== STATE.RUNNING) acc = 0;
      if (steps > 0) renderAll();
    }
    drawBoard(now);  // keeps the food pulsing even while paused
  }
  function onEvent(ev) {
    switch (ev) {
      case EVENT.ATE: sfx("move"); break;
      case EVENT.CRASHED: sfx("error"); break;
      case EVENT.CLEARED: sfx("win"); break;
      case EVENT.WON: sfx("win"); break;
      case EVENT.LOST: sfx("gameover"); break;
      default: break;
    }
    if (ev !== EVENT.NONE && ev !== EVENT.ATE) syncMusic();
  }

  // ----- HUD + overlay -----
  function renderAll() {
    resizeIfNeeded();
    const hearts = "♥".repeat(Math.max(0, game.lives())) + "♡".repeat(Math.max(0, game.maxLives() - game.lives()));
    hudEls.level.innerHTML = "Nível <b>" + game.level() + "</b> de " + game.levelCount();
    hudEls.lives.innerHTML = "<b>" + hearts + "</b>";
    hudEls.score.innerHTML = "Pontos <b>" + game.score() + "</b>";
    hudEls.food.innerHTML = "Comida <b>" + game.eaten() + "</b> de " + game.foodGoal();
    renderOverlay();
  }
  function renderOverlay() {
    overlay.innerHTML = "";
    const s = game.state();
    let title = "", cls = "", text = "", buttons = [];
    if (s === STATE.CRASHED) {
      title = "Bateu! 💥"; cls = "lose";
      text = "Restam " + game.lives() + (game.lives() === 1 ? " vida." : " vidas.");
      buttons = [button("Tentar de novo", "primary", next)];
    } else if (s === STATE.CLEARED) {
      title = "Nível concluído! 🎉"; cls = "win";
      text = "Próximo: nível " + (game.level() + 1) + " de " + game.levelCount() + ".";
      buttons = [button("Próximo nível", "primary", next)];
    } else if (s === STATE.VICTORY) {
      title = "Você venceu! 🏆"; cls = "win";
      text = "A cobra limpou todos os níveis com " + game.score() + " pontos.";
      buttons = [button("Jogar de novo", "primary", playAgain), button("Menu", "", () => showMenu())];
    } else if (s === STATE.GAME_OVER) {
      title = "Fim de jogo 🐍"; cls = "lose";
      text = "Acabaram as vidas no nível " + game.level() + ", com " + game.score() + " pontos.";
      buttons = [button("Jogar de novo", "primary", playAgain), button("Menu", "", () => showMenu())];
    } else if (paused) {
      title = "Pausado"; text = "Espaço ou o botão para continuar.";
      buttons = [button("▶ Continuar", "primary", togglePause)];
    } else {
      return;
    }
    const box = el("div", "box");
    const h = el("h2", cls, title);
    const row = el("div", "row");
    row.append(...buttons);
    box.append(h, el("p", "", text), row);
    overlay.append(box);
  }

  // ----- canvas -----
  function resizeIfNeeded() {
    const rows = game.rows(), cols = game.cols();
    const maxW = Math.min(app.clientWidth || 900, 980);
    const maxH = Math.max(240, window.innerHeight - 270);
    const size = clamp(Math.floor(Math.min(maxW / cols, maxH / rows)), 4, 40);
    const key = rows + "x" + cols + "@" + size;
    if (key === gridKey) return;
    gridKey = key;
    cellSize = size;
    dpr = window.devicePixelRatio || 1;
    canvas.width = cols * size * dpr;
    canvas.height = rows * size * dpr;
    canvas.style.width = cols * size + "px";
    canvas.style.height = rows * size + "px";
  }
  window.addEventListener("resize", () => {
    if (screen === "game") { gridKey = ""; renderAll(); drawBoard(performance.now()); }
  });

  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  let palette = null;
  function colors() {
    if (!palette) {
      palette = {
        floor: cssVar("--floor"), floorAlt: cssVar("--floor-alt"),
        wall: cssVar("--wall"), wallTop: cssVar("--wall-top"), wallShade: cssVar("--wall-shade"),
        snake: cssVar("--snake"), tail: cssVar("--snake-tail"), dead: cssVar("--snake-dead"),
        food: cssVar("--food"),
      };
    }
    return palette;
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function mix(a, b, t) {  // a, b: "#rrggbb"
    const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    const ch = (s) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
    return "rgb(" + ch(16) + "," + ch(8) + "," + ch(0) + ")";
  }

  function drawBoard(now) {
    if (screen !== "game" || !ctx) return;
    const P = colors();
    const rows = game.rows(), cols = game.cols(), s = cellSize;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cols * s, rows * s);

    // floor + walls (invisible walls stay transparent: they shape the maze)
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const t = game.cell(r, c);
        if (t === CELL.INVISIBLE) continue;
        ctx.fillStyle = ((r + c) % 2) ? P.floorAlt : P.floor;
        ctx.fillRect(c * s, r * s, s, s);
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (game.cell(r, c) !== CELL.WALL) continue;
        const x = c * s, y = r * s, pad = Math.max(1, s * 0.06);
        ctx.fillStyle = P.wallShade;
        roundRect(x + pad, y + pad, s - 2 * pad, s - 2 * pad, s * 0.22); ctx.fill();
        ctx.fillStyle = P.wall;
        roundRect(x + pad, y + pad, s - 2 * pad, s - 2 * pad - s * 0.12, s * 0.22); ctx.fill();
        ctx.fillStyle = P.wallTop;
        roundRect(x + pad + s * 0.12, y + pad + s * 0.1, s - 2 * pad - s * 0.24, s * 0.14, s * 0.07); ctx.fill();
      }
    }

    // food: a pulsing star
    if (game.showFood()) {
      const fx = game.foodCol() * s + s / 2, fy = game.foodRow() * s + s / 2;
      const pulse = 1 + 0.12 * Math.sin(now / 180);
      ctx.save();
      ctx.shadowColor = P.food; ctx.shadowBlur = s * 0.6;
      ctx.fillStyle = P.food;
      star(fx, fy, s * 0.42 * pulse, s * 0.18 * pulse);
      ctx.fill();
      ctx.restore();
    }

    // snake
    const body = fromVector(game.snakeBody());
    const n = body.length / 2;
    const alive = game.alive();
    const radius = s * 0.4;
    for (let i = n - 1; i >= 0; i--) {
      const r = body[2 * i], c = body[2 * i + 1];
      const cx = c * s + s / 2, cy = r * s + s / 2;
      const t = n > 1 ? i / (n - 1) : 0;
      ctx.fillStyle = alive ? mix(P.snake, P.tail, t) : P.dead;
      // bridge to the next segment toward the head, so the body looks continuous
      if (i > 0) {
        const pr = body[2 * (i - 1)], pc = body[2 * (i - 1) + 1];
        const px = pc * s + s / 2, py = pr * s + s / 2;
        const w = radius * 1.7;
        ctx.fillRect(Math.min(cx, px) - (cx === px ? w / 2 : 0), Math.min(cy, py) - (cy === py ? w / 2 : 0),
                     cx === px ? w : Math.abs(cx - px), cy === py ? w : Math.abs(cy - py));
      }
      ctx.beginPath();
      ctx.arc(cx, cy, i === 0 ? radius * 1.12 : radius * (1 - 0.25 * t), 0, Math.PI * 2);
      ctx.fill();
    }
    if (n > 0) drawEyes(body[1] * s + s / 2, body[0] * s + s / 2, game.direction(), alive);
  }

  function star(cx, cy, outer, inner) {
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const rad = k % 2 === 0 ? outer : inner;
      const a = -Math.PI / 2 + k * Math.PI / 5;
      ctx.lineTo(cx + rad * Math.cos(a), cy + rad * Math.sin(a));
    }
    ctx.closePath();
  }

  function drawEyes(cx, cy, dir, alive) {
    const s = cellSize;
    const f = { [DIR.UP]: [0, -1], [DIR.DOWN]: [0, 1], [DIR.LEFT]: [-1, 0], [DIR.RIGHT]: [1, 0] }[dir] || [1, 0];
    const side = [-f[1], f[0]];  // perpendicular to the heading
    const fwd = s * 0.14, apart = s * 0.17, er = Math.max(1.5, s * 0.09);
    for (const k of [-1, 1]) {
      const ex = cx + f[0] * fwd + side[0] * apart * k;
      const ey = cy + f[1] * fwd + side[1] * apart * k;
      if (alive) {
        ctx.fillStyle = "#ffffff";
        ctx.beginPath(); ctx.arc(ex, ey, er, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#14213d";
        ctx.beginPath(); ctx.arc(ex + f[0] * er * 0.35, ey + f[1] * er * 0.35, er * 0.55, 0, Math.PI * 2); ctx.fill();
      } else {  // X eyes
        ctx.strokeStyle = "#14213d"; ctx.lineWidth = Math.max(1.2, s * 0.05);
        ctx.beginPath();
        ctx.moveTo(ex - er, ey - er); ctx.lineTo(ex + er, ey + er);
        ctx.moveTo(ex + er, ey - er); ctx.lineTo(ex - er, ey + er);
        ctx.stroke();
      }
    }
  }

  // ===== Keyboard ============================================================
  document.addEventListener("keydown", (ev) => {
    if (!game) return;
    if (ev.target && (ev.target.tagName === "INPUT" || ev.target.tagName === "SELECT") && ev.key !== "Enter") return;
    const key = ev.key;
    if (key === "m" || key === "M") { toggleMute(); return; }
    if (screen === "menu") {
      if (key === "Enter" && menuStart) { ev.preventDefault(); menuStart(); }
      return;
    }
    const s = game.state();
    if (key === "Enter") {
      ev.preventDefault();
      if (s === STATE.CRASHED || s === STATE.CLEARED) next();
      else if (s === STATE.VICTORY || s === STATE.GAME_OVER) playAgain();
      else if (paused) togglePause();
    } else if (key === " ") {
      ev.preventDefault();
      if (s === STATE.RUNNING) togglePause();
    } else if (key === "+" || key === "=") {
      changeSpeed(+1);
    } else if (key === "-" || key === "_") {
      changeSpeed(-1);
    } else if (key === "Escape") {
      showMenu();
    }
  });
})();
