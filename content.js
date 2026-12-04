// Dive Party: the panel that sits on krillion.io.
// It reads your progress with KPReader, shares only your tiers with the room
// while you play, and uploads your answers once you've finished all 7.

(() => {
  if (window.__divePartyLoaded) return;
  window.__divePartyLoaded = true;

  const ROUNDS = KPReader.ROUNDS;
  const POLL_MS = 1500;
  const COUNTDOWN_MS = 10000;
  const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O, they look like 1 and 0

  const TIER_BY_PTS = { 0: "miss", 10: "plankton", 30: "schooler", 60: "rare", 85: "deepcut", 100: "krillion" };
  const TIER_NAME = {
    miss: "No points",
    plankton: "Plankton",
    schooler: "Schooler",
    rare: "Rare",
    deepcut: "Deep cut",
    krillion: "One in a krillion",
  };

  const S = {
    me: null, // { id, name }
    code: null, // room code you're in
    room: null, // latest copy of the room from the database
    day: todayEastern(),
    mine: { progress: {}, answers: null, finished: false, score: 0 },
    ui: { hidden: false, x: null, y: null },
    error: "",
    polling: false,
  };

  // ---------- small helpers ----------

  function todayEastern() {
    // A new dive starts at midnight Eastern, so the "day" follows that clock.
    return new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  }

  function randomId() {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function makeCode() {
    let code = "";
    for (let i = 0; i < 4; i++) code += CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)];
    return code;
  }

  function esc(str) {
    return String(str == null ? "" : str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }

  function tierOf(pts) {
    return TIER_BY_PTS[pts] || (pts > 0 ? "rare" : "miss");
  }

  function totalOf(p) {
    return Object.values(p.progress || {}).reduce((sum, r) => sum + (r.pts || 0), 0);
  }

  function roundsOf(p) {
    return Object.keys(p.progress || {}).length;
  }

  function meters(points) {
    return (points * 10).toLocaleString("en-US") + "m";
  }

  const store = {
    get: (keys) => new Promise((resolve) => chrome.storage.local.get(keys, resolve)),
    set: (obj) => new Promise((resolve) => chrome.storage.local.set(obj, resolve)),
  };

  function db(method, path, body) {
    return new Promise((resolve) => {
      const reloaded = { ok: false, error: "The extension was reloaded. Refresh this page." };
      try {
        chrome.runtime.sendMessage({ type: "db", method, path, body }, (res) => {
          if (chrome.runtime.lastError || !res) resolve(reloaded);
          else resolve(res);
        });
      } catch (e) {
        resolve(reloaded);
      }
    });
  }

  function fail(message) {
    S.error = message || "";
    render();
  }

  // ---------- room actions ----------

  async function createRoom() {
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = makeCode();
      const check = await db("GET", `rooms/${code}/created`);
      if (!check.ok) return fail(check.error);
      if (check.data === null) {
        const made = await db("PUT", `rooms/${code}`, { created: Date.now(), day: S.day });
        if (!made.ok) return fail(made.error);
        return joinRoom(code);
      }
    }
    fail("Couldn't make a room. Try again.");
  }

  async function joinRoom(rawCode, quietRejoin) {
    const code = String(rawCode || "").toUpperCase().replace(/[^A-Z]/g, "");
    if (code.length !== 4) return fail("Room codes are 4 letters.");

    const res = await db("GET", `rooms/${code}`);
    if (!res.ok) return fail(res.error);

    // A room only lasts for one day's dive.
    if (!res.data || res.data.day !== S.day) {
      if (quietRejoin) return setCode(null);
      return fail(res.data ? "That room was for an earlier dive." : "No room with that code.");
    }

    S.room = res.data;
    await setCode(code);
    const existing = res.data.players && res.data.players[S.me.id];
    await db("PATCH", `rooms/${code}/players/${S.me.id}`, { joined: (existing && existing.joined) || Date.now() });
    S.error = "";
    await pushMine();
    poll();
  }

  async function leaveRoom() {
    const code = S.code;
    await setCode(null);
    S.room = null;
    S.error = "";
    render();
    if (code) await db("DELETE", `rooms/${code}/players/${S.me.id}`);
  }

  async function setCode(code) {
    S.code = code;
    await store.set({ kpCode: code });
    render();
  }

  async function pushMine() {
    if (!S.code) return;
    const body = {
      name: S.me.name,
      progress: S.mine.progress,
      score: S.mine.score,
      finished: S.mine.finished,
      seen: Date.now(),
    };
    // Answers only leave your computer once you've played all 7 prompts.
    if (S.mine.finished && S.mine.answers) body.answers = S.mine.answers;
    const res = await db("PATCH", `rooms/${S.code}/players/${S.me.id}`, body);
    if (!res.ok) fail(res.error);
  }

  async function poll() {
    if (!S.code || S.polling || document.hidden) return;
    S.polling = true;
    const res = await db("GET", `rooms/${S.code}`);
    S.polling = false;
    if (!S.code) return;
    if (!res.ok) return fail(res.error);
    if (res.data === null) {
      await setCode(null);
      return fail("That room no longer exists.");
    }
    S.room = res.data;
    if (S.error && !S.error.startsWith("The extension")) S.error = "";
    render();
  }

  // ---------- reading the game ----------

  function readPage() {
    if (location.pathname !== "/") return; // only the daily dive, not Unlimited or packs
    const game = KPReader.read(document);
    if (!game) return;

    let changed = false;
    for (const [key, value] of Object.entries(game.rounds)) {
      if (!S.mine.progress[key]) {
        S.mine.progress[key] = value;
        changed = true;
      }
    }
    if (game.score !== null && game.score !== S.mine.score) {
      S.mine.score = game.score;
      changed = true;
    }
    if (game.finished && !S.mine.finished) {
      S.mine.finished = true;
      S.mine.answers = game.answers;
      changed = true;
    }

    if (changed) {
      store.set({ kpDive: { day: S.day, mine: S.mine } });
      pushMine();
      render();
    }
  }

  function watchPage() {
    let timer = null;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(readPage, 200);
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["data-phase", "class"],
    });
  }

  // ---------- the panel ----------

  const CSS = `
    :host { all: initial; }
    .panel {
      position: fixed; top: 140px; right: 16px; width: 296px;
      max-height: calc(100vh - 180px); display: flex; flex-direction: column;
      background: rgba(5, 10, 20, 0.94);
      border: 1px solid var(--hairline, rgba(150, 190, 210, 0.18));
      color: var(--color-foam, #e4eef2);
      font: 13px/1.45 ui-monospace, "Cascadia Mono", Consolas, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      z-index: 2147483000;
    }
    .panel.is-hidden { width: auto; }
    .bar {
      display: flex; align-items: center; gap: 10px;
      padding: 8px 10px; border-bottom: 1px solid var(--hairline, rgba(150, 190, 210, 0.18));
      cursor: grab; user-select: none;
    }
    .bar:active { cursor: grabbing; }
    .label { font-size: 11px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--color-drift, #8ea3b0); }
    .code { font-size: 14px; letter-spacing: 0.22em; color: var(--color-lumen-cyan, #63e6ff); }
    .spacer { flex: 1; }
    button {
      font: inherit; font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase;
      color: var(--color-drift, #8ea3b0); background: none; border: 0; padding: 2px 0; cursor: pointer;
    }
    button:hover { color: var(--color-lumen-cyan, #63e6ff); }
    .btn {
      display: block; width: 100%; padding: 8px 10px; text-align: center;
      border: 1px solid rgba(142, 163, 176, 0.4); color: var(--color-foam, #e4eef2);
    }
    .btn.primary { border-color: var(--color-lumen-cyan, #63e6ff); color: var(--color-lumen-cyan, #63e6ff); }
    .btn.primary:hover { background: rgba(99, 230, 255, 0.08); }
    .body { padding: 10px 12px 12px; overflow-y: auto; }
    .field { display: block; margin-bottom: 12px; }
    .field span { display: block; margin-bottom: 2px; }
    input {
      font: inherit; width: 100%; box-sizing: border-box; padding: 4px 0; outline: none;
      background: transparent; color: var(--color-foam, #e4eef2);
      border: 0; border-bottom: 1px solid rgba(142, 163, 176, 0.4);
    }
    input:focus { border-bottom-color: var(--color-lumen-cyan, #63e6ff); }
    input.code-input { letter-spacing: 0.22em; text-transform: uppercase; }
    .join { display: grid; grid-template-columns: 1fr 72px; gap: 10px; align-items: end; }
    .or { margin: 14px 0 6px; }
    .row { display: grid; grid-template-columns: minmax(0, 1fr) auto 62px; align-items: center; gap: 10px; padding: 5px 0; }
    .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .name em { font-style: normal; font-size: 11px; color: var(--color-drift, #8ea3b0); margin-left: 4px; }
    .cells { display: flex; gap: 3px; }
    .cell { display: block; width: 9px; height: 9px; box-sizing: border-box; border: 1px solid rgba(142, 163, 176, 0.35); }
    .cell.cur { border-color: var(--color-foam, #e4eef2); }
    .cell.t-miss { border-color: rgba(255, 92, 92, 0.75); }
    .cell.t-plankton { background: var(--tier-plankton, #7d9aa6); border: 0; }
    .cell.t-schooler { background: var(--tier-schooler, #4fd1c5); border: 0; }
    .cell.t-rare { background: var(--tier-rare, #a78bfa); border: 0; }
    .cell.t-deepcut { background: var(--tier-deepcut, #f5a524); border: 0; }
    .cell.t-krillion { background: var(--tier-krillion, #ff5d8f); border: 0; }
    .depth { text-align: right; }
    .depth.done { color: var(--color-lumen-cyan, #63e6ff); }
    .note { margin: 10px 0 0; padding-top: 10px; border-top: 1px solid var(--hairline, rgba(150, 190, 210, 0.18)); color: var(--color-drift, #8ea3b0); font-size: 12px; }
    .note .btn { margin-top: 8px; }
    .count { font-size: 30px; line-height: 1.1; text-align: center; letter-spacing: 0.08em; color: var(--color-foam, #e4eef2); margin-top: 4px; }
    .q { display: flex; gap: 8px; margin: 14px 0 4px; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--color-drift, #8ea3b0); }
    .q:first-child { margin-top: 2px; }
    .qn { color: var(--color-foam, #e4eef2); }
    .ans { display: grid; grid-template-columns: 70px minmax(0, 1fr) 28px; gap: 8px; padding: 2px 0 2px 16px; }
    .who { color: var(--color-drift, #8ea3b0); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .what { overflow-wrap: anywhere; }
    .what.none { color: var(--color-drift, #8ea3b0); }
    .pts { text-align: right; }
    .pts.t-miss { color: rgba(255, 92, 92, 0.9); }
    .pts.t-plankton { color: var(--tier-plankton, #7d9aa6); }
    .pts.t-schooler { color: var(--tier-schooler, #4fd1c5); }
    .pts.t-rare { color: var(--tier-rare, #a78bfa); }
    .pts.t-deepcut { color: var(--tier-deepcut, #f5a524); }
    .pts.t-krillion { color: var(--tier-krillion, #ff5d8f); }
    .best { margin: 0 0 4px; color: var(--color-lumen-cyan, #63e6ff); }
    .err:empty { display: none; }
    .err { margin: 0; padding: 0 12px 10px; font-size: 12px; color: #ff7a7a; }
    .tab { padding: 7px 10px; color: var(--color-foam, #e4eef2); text-transform: none; letter-spacing: 0.04em; font-size: 12px; }
  `;

  let host = null;
  let panel = null;
  let lastHtml = "";

  function mountPanel() {
    host = document.createElement("div");
    host.id = "dive-party";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${CSS}</style><div class="panel"></div>`;
    panel = shadow.querySelector(".panel");
    document.body.appendChild(host);

    panel.addEventListener("click", onClick);
    panel.addEventListener("submit", onSubmit);
    panel.addEventListener("pointerdown", onDragStart);
    // Keep typing in the panel from reaching the game's keyboard shortcuts.
    ["keydown", "keyup", "keypress"].forEach((type) =>
      host.addEventListener(type, (e) => e.stopPropagation())
    );
    window.addEventListener("resize", placePanel);

    placePanel();
    render();
  }

  function placePanel() {
    if (!panel) return;
    if (S.ui.x == null) {
      panel.style.left = "auto";
      panel.style.right = "16px";
      panel.style.top = "140px";
      return;
    }
    const w = panel.offsetWidth || 296;
    panel.style.right = "auto";
    panel.style.left = Math.max(0, Math.min(S.ui.x, window.innerWidth - w)) + "px";
    panel.style.top = Math.max(0, Math.min(S.ui.y, window.innerHeight - 40)) + "px";
  }

  function onDragStart(e) {
    const bar = e.target.closest("[data-drag]");
    if (!bar || e.target.closest("button")) return;
    const box = panel.getBoundingClientRect();
    const dx = e.clientX - box.left;
    const dy = e.clientY - box.top;
    const move = (ev) => {
      S.ui.x = ev.clientX - dx;
      S.ui.y = ev.clientY - dy;
      placePanel();
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      store.set({ kpUi: S.ui });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    e.preventDefault();
  }

  async function saveName() {
    const input = panel.querySelector("[name=name]");
    const name = input ? input.value.trim().slice(0, 16) : "";
    if (!name) {
      fail("Add your name first.");
      return false;
    }
    S.me.name = name;
    await store.set({ kpMe: S.me });
    S.error = "";
    return true;
  }

  // Pressing Enter anywhere in the form means "Join".
  async function onSubmit(e) {
    e.preventDefault();
    if (!(await saveName())) return;
    const code = panel.querySelector("[name=code]").value;
    if (!code.trim()) return fail("Type a room code, or make a new room.");
    return joinRoom(code);
  }

  async function onClick(e) {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;

    if (act === "create") {
      if (await saveName()) createRoom();
    } else if (act === "hide" || act === "show") {
      S.ui.hidden = act === "hide";
      store.set({ kpUi: S.ui });
      render();
    } else if (act === "copy") {
      try {
        await navigator.clipboard.writeText(S.code);
        btn.textContent = "Copied";
        setTimeout(() => (btn.textContent = "Copy"), 1200);
      } catch (err) {
        fail("Couldn't copy. The code is " + S.code + ".");
      }
    } else if (act === "leave") {
      leaveRoom();
    } else if (act === "countdown") {
      const res = await db("PATCH", `rooms/${S.code}`, { startAt: Date.now() + COUNTDOWN_MS });
      if (!res.ok) return fail(res.error);
      poll();
    } else if (act === "reveal") {
      const res = await db("PATCH", `rooms/${S.code}`, { revealed: true });
      if (!res.ok) return fail(res.error);
      poll();
    }
  }

  function players() {
    const all = (S.room && S.room.players) || {};
    return Object.entries(all)
      .map(([id, p]) => Object.assign({ id }, p))
      .filter((p) => p.name)
      .sort((a, b) => (a.joined || 0) - (b.joined || 0));
  }

  function setupHtml() {
    return `
      <header class="bar" data-drag>
        <span class="label">Dive party</span><span class="spacer"></span>
        <button type="button" data-act="hide">Hide</button>
      </header>
      <form class="body" autocomplete="off">
        <label class="field">
          <span class="label">Your name</span>
          <input name="name" maxlength="16" value="${esc(S.me.name)}">
        </label>
        <button class="btn primary" type="button" data-act="create">Make a room</button>
        <p class="label or">Or join one</p>
        <div class="join">
          <input name="code" class="code-input" maxlength="4" placeholder="CODE">
          <button class="btn" type="submit" data-act="join">Join</button>
        </div>
      </form>
      <p class="err">${esc(S.error)}</p>`;
  }

  function rowHtml(p) {
    const done = roundsOf(p);
    let cells = "";
    for (let i = 1; i <= ROUNDS; i++) {
      const r = p.progress && p.progress["r" + i];
      if (r) {
        const t = tierOf(r.pts);
        cells += `<i class="cell t-${t}" title="Prompt ${i}: ${TIER_NAME[t]}"></i>`;
      } else {
        cells += `<i class="cell${i === done + 1 ? " cur" : ""}"></i>`;
      }
    }
    const isMe = p.id === S.me.id;
    return `
      <div class="row">
        <span class="name">${esc(p.name)}${isMe ? "<em>you</em>" : ""}</span>
        <span class="cells">${cells}</span>
        <span class="depth${p.finished ? " done" : ""}">${meters(totalOf(p))}</span>
      </div>`;
  }

  function noteHtml(list, revealed) {
    const startAt = S.room && S.room.startAt;
    const now = Date.now();
    if (startAt && now < startAt + 3000) {
      const left = Math.ceil((startAt - now) / 1000);
      return `<div class="note"><p class="label">${left > 0 ? "Dive starts in" : "Go"}</p>
        <div class="count">${left > 0 ? left : "Dive"}</div></div>`;
    }
    if (revealed) return "";

    const anyStarted = list.some((p) => roundsOf(p) > 0);
    const me = list.find((p) => p.id === S.me.id);
    if (me && me.finished) {
      const waiting = list.filter((p) => !p.finished).map((p) => esc(p.name)).join(", ");
      return `<div class="note">You're done. Answers show up when ${waiting || "everyone"} finishes.
        <button class="btn" type="button" data-act="reveal">Show answers now</button></div>`;
    }
    if (!anyStarted) {
      return `<div class="note">Send your friends the code. When everyone's in, start a countdown and open the dive on Go.
        <button class="btn primary" type="button" data-act="countdown">Start a 10 second countdown</button></div>`;
    }
    return `<div class="note">Answers stay hidden until everyone finishes.</div>`;
  }

  function revealHtml(list) {
    const finished = list.filter((p) => p.finished && p.answers);
    if (!finished.length) return "";
    const top = Math.max(...finished.map(totalOf));
    const leaders = finished.filter((p) => totalOf(p) === top).map((p) => esc(p.name));
    let out = `<p class="best">${leaders.length > 1 ? "Tied for deepest" : "Deepest"}: ${leaders.join(" and ")}, ${meters(top)}</p>`;
    for (let i = 1; i <= ROUNDS; i++) {
      const key = "r" + i;
      const q = finished.map((p) => p.answers[key] && p.answers[key].q).find(Boolean) || `Prompt ${i}`;
      out += `<div class="q"><span class="qn">${i}</span><span>${esc(q)}</span></div>`;
      for (const p of finished) {
        const a = p.answers[key] || { a: "", pts: 0 };
        const t = tierOf(a.pts || 0);
        out += `<div class="ans"><span class="who">${esc(p.name)}</span>
          <span class="what${a.a ? "" : " none"}">${a.a ? esc(a.a) : "no answer"}</span>
          <span class="pts t-${t}">${a.pts || 0}</span></div>`;
      }
    }
    return out;
  }

  function roomHtml() {
    const list = players();
    const revealed = list.length > 0 && (list.every((p) => p.finished) || Boolean(S.room && S.room.revealed));
    const rows = list.length ? list.map(rowHtml).join("") : `<p class="label">Joining...</p>`;
    return `
      <header class="bar" data-drag>
        <span class="label">Room</span><span class="code">${esc(S.code)}</span><span class="spacer"></span>
        <button type="button" data-act="copy">Copy</button>
        <button type="button" data-act="hide">Hide</button>
        <button type="button" data-act="leave">Leave</button>
      </header>
      <div class="body">
        ${rows}
        ${noteHtml(list, revealed)}
        ${revealed ? `<div class="note">${revealHtml(list)}</div>` : ""}
      </div>
      ${S.error ? `<p class="err">${esc(S.error)}</p>` : ""}`;
  }

  function hiddenHtml() {
    const mini = S.code
      ? players().map((p) => `${esc(p.name)} ${roundsOf(p)}/${ROUNDS}`).join(" · ")
      : "";
    return `<button class="tab" type="button" data-act="show">Dive party${mini ? " · " + mini : ""}</button>`;
  }

  function render() {
    if (!panel) return;
    panel.classList.toggle("is-hidden", S.ui.hidden);

    let view;
    let html;
    if (S.ui.hidden) {
      view = "hidden";
      html = hiddenHtml();
    } else if (!S.code) {
      view = "setup";
      // Don't rebuild the form while someone is typing in it.
      if (panel.dataset.view === "setup") {
        const err = panel.querySelector(".err");
        if (err) err.textContent = S.error;
        return;
      }
      html = setupHtml();
    } else {
      view = "room";
      html = roomHtml();
    }

    if (html === lastHtml && panel.dataset.view === view) return;
    const scroller = panel.querySelector(".body");
    const scrollTop = scroller ? scroller.scrollTop : 0;
    panel.dataset.view = view;
    panel.innerHTML = html;
    lastHtml = html;
    const newScroller = panel.querySelector(".body");
    if (newScroller && view === "room") newScroller.scrollTop = scrollTop;
    placePanel();
  }

  // ---------- start up ----------

  async function init() {
    const saved = await store.get(["kpMe", "kpCode", "kpUi", "kpDive"]);
    S.me = saved.kpMe || { id: randomId(), name: "" };
    if (!saved.kpMe) await store.set({ kpMe: S.me });
    Object.assign(S.ui, saved.kpUi || {});
    if (saved.kpDive && saved.kpDive.day === S.day) S.mine = saved.kpDive.mine;

    mountPanel();
    watchPage();
    readPage();
    if (saved.kpCode) await joinRoom(saved.kpCode, true);

    setInterval(poll, POLL_MS);
    setInterval(() => {
      // Redraw every quarter second while a countdown is running.
      const startAt = S.room && S.room.startAt;
      if (startAt && Date.now() < startAt + 3500) render();
    }, 250);
    document.addEventListener("visibilitychange", poll);
  }

  init();
})();
