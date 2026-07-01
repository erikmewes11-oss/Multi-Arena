const state = {
  code: "",
  playerId: "",
  latest: null,
  info: null,
  keys: new Set(),
  pointer: { x: 1, y: 0, down: false },
  loopsStarted: false,
  dpr: Math.max(1, Math.min(window.devicePixelRatio || 1, 2))
};

const els = {
  joinScreen: document.querySelector("#joinScreen"),
  gameScreen: document.querySelector("#gameScreen"),
  joinForm: document.querySelector("#joinForm"),
  nameInput: document.querySelector("#nameInput"),
  codeInput: document.querySelector("#codeInput"),
  createButton: document.querySelector("#createButton"),
  joinMessage: document.querySelector("#joinMessage"),
  roomCode: document.querySelector("#roomCode"),
  playerCount: document.querySelector("#playerCount"),
  copyCodeButton: document.querySelector("#copyCodeButton"),
  copyLinkButton: document.querySelector("#copyLinkButton"),
  leaveButton: document.querySelector("#leaveButton"),
  inviteLink: document.querySelector("#inviteLink"),
  lanLinks: document.querySelector("#lanLinks"),
  leaderboard: document.querySelector("#leaderboard"),
  playersList: document.querySelector("#playersList"),
  eventFeed: document.querySelector("#eventFeed"),
  canvas: document.querySelector("#arena")
};

const ctx = els.canvas.getContext("2d");
const params = new URLSearchParams(window.location.search);
const roomFromUrl = params.get("room");
if (roomFromUrl) els.codeInput.value = roomFromUrl.toUpperCase().slice(0, 5);
els.nameInput.value = localStorage.getItem("arenaName") || "";

init();

async function init() {
  try {
    state.info = await api("/api/info");
  } catch (error) {
    setMessage(error.message);
  }
  bindEvents();
  resizeCanvas();
  requestAnimationFrame(draw);
}

function bindEvents() {
  els.createButton.addEventListener("click", createRoom);
  els.joinForm.addEventListener("submit", function (event) {
    event.preventDefault();
    joinRoom();
  });
  els.copyCodeButton.addEventListener("click", function (event) {
    copyText(state.code, event.currentTarget, "Code kopiert");
  });
  els.copyLinkButton.addEventListener("click", function (event) {
    copyText(buildInviteLink(), event.currentTarget, "Link kopiert");
  });
  els.leaveButton.addEventListener("click", leaveRoom);
  els.codeInput.addEventListener("input", function () {
    els.codeInput.value = els.codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5);
  });

  window.addEventListener("resize", resizeCanvas);
  window.addEventListener("keydown", function (event) {
    if (trackKey(event.code)) event.preventDefault();
  });
  window.addEventListener("keyup", function (event) {
    if (state.keys.delete(event.code)) event.preventDefault();
  });

  els.canvas.addEventListener("pointermove", setPointerAim);
  els.canvas.addEventListener("pointerdown", function (event) {
    els.canvas.setPointerCapture(event.pointerId);
    state.pointer.down = true;
    setPointerAim(event);
  });
  els.canvas.addEventListener("pointerup", function (event) {
    state.pointer.down = false;
    setPointerAim(event);
  });
  els.canvas.addEventListener("pointercancel", function () {
    state.pointer.down = false;
  });

  window.addEventListener("beforeunload", function () {
    if (!state.code || !state.playerId) return;
    const payload = JSON.stringify({ code: state.code, playerId: state.playerId });
    navigator.sendBeacon("/api/leave", new Blob([payload], { type: "application/json" }));
  });
}

function trackKey(code) {
  const tracked = [
    "KeyW",
    "KeyA",
    "KeyS",
    "KeyD",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "Space"
  ];
  if (!tracked.includes(code)) return false;
  state.keys.add(code);
  return true;
}

async function createRoom() {
  const name = getPlayerName();
  if (!name) return;
  try {
    setMessage("");
    const result = await api("/api/create", { method: "POST", body: { name: name } });
    enterGame(result);
  } catch (error) {
    setMessage(error.message);
  }
}

async function joinRoom() {
  const name = getPlayerName();
  if (!name) return;
  const code = els.codeInput.value.trim().toUpperCase();
  if (code.length < 5) {
    setMessage("Bitte einen 5-stelligen Code eingeben.");
    return;
  }
  try {
    setMessage("");
    const result = await api("/api/join", { method: "POST", body: { name: name, code: code } });
    enterGame(result);
  } catch (error) {
    setMessage(error.message);
  }
}

function getPlayerName() {
  const name = els.nameInput.value.trim();
  if (!name) {
    setMessage("Bitte gib einen Namen ein.");
    els.nameInput.focus();
    return "";
  }
  localStorage.setItem("arenaName", name);
  return name;
}

function enterGame(result) {
  state.code = result.code;
  state.playerId = result.playerId;
  state.latest = result.state;
  els.joinScreen.hidden = true;
  els.gameScreen.hidden = false;
  els.roomCode.textContent = state.code;
  els.inviteLink.value = buildInviteLink();
  renderLanLinks();
  resizeCanvas();
  updateSidebar();
  history.replaceState(null, "", "/?room=" + state.code);

  if (!state.loopsStarted) {
    state.loopsStarted = true;
    window.setInterval(sendInput, 48);
    window.setInterval(pollState, 80);
  }
}

async function leaveRoom() {
  if (state.code && state.playerId) {
    await api("/api/leave", {
      method: "POST",
      body: { code: state.code, playerId: state.playerId }
    }).catch(function () {});
  }
  state.code = "";
  state.playerId = "";
  state.latest = null;
  els.gameScreen.hidden = true;
  els.joinScreen.hidden = false;
  history.replaceState(null, "", "/");
}

async function pollState() {
  if (!state.code || !state.playerId) return;
  try {
    state.latest = await api("/api/state?code=" + state.code + "&playerId=" + state.playerId);
    updateSidebar();
  } catch (error) {
    setMessage(error.message);
    await leaveRoom();
  }
}

async function sendInput() {
  if (!state.code || !state.playerId) return;
  const me = findMe();
  const aim = getAimVector(me);
  await api("/api/input", {
    method: "POST",
    body: {
      code: state.code,
      playerId: state.playerId,
      input: {
        up: state.keys.has("KeyW") || state.keys.has("ArrowUp"),
        down: state.keys.has("KeyS") || state.keys.has("ArrowDown"),
        left: state.keys.has("KeyA") || state.keys.has("ArrowLeft"),
        right: state.keys.has("KeyD") || state.keys.has("ArrowRight"),
        fire: state.pointer.down || state.keys.has("Space"),
        aimX: aim.x,
        aimY: aim.y
      }
    }
  }).catch(function () {});
}

function findMe() {
  if (!state.latest) return null;
  return state.latest.players.find(function (player) {
    return player.id === state.playerId;
  }) || null;
}

function getAimVector(me) {
  if (!me) return { x: 1, y: 0 };
  const x = state.pointer.x - me.x;
  const y = state.pointer.y - me.y;
  const length = Math.hypot(x, y);
  if (length < 0.01) return { x: me.aimX || 1, y: me.aimY || 0 };
  return { x: x / length, y: y / length };
}

function setPointerAim(event) {
  if (!state.latest) return;
  const rect = els.canvas.getBoundingClientRect();
  state.pointer.x = ((event.clientX - rect.left) / rect.width) * state.latest.arena.width;
  state.pointer.y = ((event.clientY - rect.top) / rect.height) * state.latest.arena.height;
}

function updateSidebar() {
  if (!state.latest) return;
  els.playerCount.textContent = state.latest.playerCount + "/" + state.latest.maxPlayers;
  replaceChildren(els.leaderboard, state.latest.leaderboard.map(createLeaderboardItem));
  replaceChildren(els.playersList, state.latest.players.map(createPlayerItem));
  replaceChildren(els.eventFeed, state.latest.events.map(createEventItem));
}

function createLeaderboardItem(player) {
  const item = document.createElement("li");
  item.className = player.online ? "" : "offline";
  item.append(createDot(player.color), createText(player.name), createScore(player.score));
  return item;
}

function createPlayerItem(player) {
  const item = document.createElement("li");
  item.className = player.online ? "" : "offline";
  item.append(createDot(player.color), createText(player.name), createText(player.hp));
  return item;
}

function createEventItem(event) {
  const item = document.createElement("li");
  item.textContent = event.text;
  return item;
}

function createDot(color) {
  const dot = document.createElement("span");
  dot.className = "dot";
  dot.style.color = color;
  return dot;
}

function createText(text) {
  const span = document.createElement("span");
  span.textContent = text;
  return span;
}

function createScore(score) {
  const span = createText(score);
  span.className = "score";
  return span;
}

function replaceChildren(parent, children) {
  parent.innerHTML = "";
  for (const child of children) parent.appendChild(child);
}

function resizeCanvas() {
  const rect = els.canvas.getBoundingClientRect();
  const logicalWidth = state.latest ? state.latest.arena.width : 960;
  const logicalHeight = state.latest ? state.latest.arena.height : 620;
  els.canvas.width = Math.max(1, Math.round(rect.width * state.dpr));
  els.canvas.height = Math.max(1, Math.round((rect.width * logicalHeight / logicalWidth) * state.dpr));
}

function draw() {
  requestAnimationFrame(draw);
  const arena = state.latest ? state.latest.arena : { width: 960, height: 620 };
  const width = els.canvas.width;
  const height = els.canvas.height;
  const scale = Math.min(width / arena.width, height / arena.height);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  ctx.clearRect(0, 0, arena.width, arena.height);
  drawArena(arena);
  if (state.latest) {
    for (const bullet of state.latest.bullets) drawBullet(bullet);
    for (const player of state.latest.players) drawPlayer(player);
    drawReticle();
  } else {
    drawIdle(arena);
  }
}

function drawArena(arena) {
  ctx.fillStyle = "#101315";
  ctx.fillRect(0, 0, arena.width, arena.height);

  ctx.strokeStyle = "rgba(255,255,255,0.055)";
  ctx.lineWidth = 1;
  for (let x = 40; x < arena.width; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, arena.height);
    ctx.stroke();
  }
  for (let y = 40; y < arena.height; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(arena.width, y);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(255,255,255,0.18)";
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, arena.width - 4, arena.height - 4);

  ctx.fillStyle = "rgba(255, 209, 102, 0.08)";
  ctx.fillRect(arena.width * 0.45, 0, arena.width * 0.1, arena.height);
  ctx.fillStyle = "rgba(77, 211, 166, 0.08)";
  ctx.fillRect(0, arena.height * 0.44, arena.width, arena.height * 0.12);
}

function drawPlayer(player) {
  const isMe = player.id === state.playerId;
  const radius = 18;

  ctx.save();
  ctx.globalAlpha = player.online ? 1 : 0.38;
  ctx.fillStyle = "rgba(0,0,0,0.32)";
  ctx.beginPath();
  ctx.ellipse(player.x, player.y + 13, radius * 0.95, 7, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = player.color;
  ctx.beginPath();
  ctx.arc(player.x, player.y, radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = isMe ? "#ffffff" : "rgba(0,0,0,0.45)";
  ctx.lineWidth = isMe ? 4 : 2;
  ctx.stroke();

  if (player.shield) {
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(player.x, player.y, radius + 7, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.strokeStyle = "#f6f7f2";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(player.x, player.y);
  ctx.lineTo(player.x + player.aimX * 28, player.y + player.aimY * 28);
  ctx.stroke();

  drawNameTag(player);
  ctx.restore();
}

function drawNameTag(player) {
  const text = player.name;
  ctx.font = "700 13px system-ui, sans-serif";
  const width = ctx.measureText(text).width + 14;
  const x = player.x - width / 2;
  const y = player.y - 42;

  ctx.fillStyle = "rgba(8,10,11,0.78)";
  roundRect(x, y, width, 22, 8);
  ctx.fill();

  ctx.fillStyle = "#f4f6f0";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, player.x, y + 11);

  const hpWidth = 44;
  ctx.fillStyle = "rgba(255,255,255,0.16)";
  roundRect(player.x - hpWidth / 2, player.y + 27, hpWidth, 6, 4);
  ctx.fill();
  ctx.fillStyle = player.hp > 45 ? "#4dd3a6" : "#ff5d73";
  roundRect(player.x - hpWidth / 2, player.y + 27, hpWidth * (player.hp / 100), 6, 4);
  ctx.fill();
}

function drawBullet(bullet) {
  ctx.fillStyle = bullet.color;
  ctx.beginPath();
  ctx.arc(bullet.x, bullet.y, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawReticle() {
  if (!findMe()) return;
  ctx.strokeStyle = "rgba(255,255,255,0.45)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(state.pointer.x, state.pointer.y, 13, 0, Math.PI * 2);
  ctx.moveTo(state.pointer.x - 18, state.pointer.y);
  ctx.lineTo(state.pointer.x - 8, state.pointer.y);
  ctx.moveTo(state.pointer.x + 8, state.pointer.y);
  ctx.lineTo(state.pointer.x + 18, state.pointer.y);
  ctx.moveTo(state.pointer.x, state.pointer.y - 18);
  ctx.lineTo(state.pointer.x, state.pointer.y - 8);
  ctx.moveTo(state.pointer.x, state.pointer.y + 8);
  ctx.lineTo(state.pointer.x, state.pointer.y + 18);
  ctx.stroke();
}

function drawIdle(arena) {
  ctx.fillStyle = "rgba(255,255,255,0.72)";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "800 26px system-ui, sans-serif";
  ctx.fillText("Multiplayer Arena", arena.width / 2, arena.height / 2);
}

function roundRect(x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

async function api(url, options) {
  const opts = options || {};
  const fetchOptions = {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json" }
  };
  if (opts.body) fetchOptions.body = JSON.stringify(opts.body);
  const response = await fetch(url, fetchOptions);
  const data = await response.json().catch(function () {
    return {};
  });
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

async function copyText(text, button, message) {
  try {
    await navigator.clipboard.writeText(text);
    setTransientButtonText(button, message);
  } catch {
    els.inviteLink.focus();
    els.inviteLink.select();
  }
}

function setTransientButtonText(button, text) {
  if (!button) return;
  const old = button.textContent;
  button.textContent = text;
  window.setTimeout(function () {
    button.textContent = old;
  }, 1100);
}

function buildInviteLink(origin) {
  const base = origin || window.location.origin;
  return base + "/?room=" + state.code;
}

function renderLanLinks() {
  els.lanLinks.innerHTML = "";
  const urls = (state.info && state.info.urls ? state.info.urls : []).filter(function (url) {
    return !url.includes("localhost");
  });
  for (const url of urls.slice(0, 2)) {
    const link = document.createElement("a");
    link.href = buildInviteLink(url);
    link.textContent = buildInviteLink(url);
    els.lanLinks.appendChild(link);
  }
}

function setMessage(text) {
  els.joinMessage.textContent = text;
}
