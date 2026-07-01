import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const env = typeof process !== "undefined" && process.env ? process.env : {};
const PORT = Number(globalThis.__ARENA_PORT || env.PORT || 3030);
const HOST = env.HOST || "0.0.0.0";
const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_PLAYERS = 5;
const ARENA = { width: 960, height: 620 };
const PLAYER_RADIUS = 18;
const BULLET_RADIUS = 5;
const PLAYER_SPEED = 270;
const BULLET_SPEED = 650;
const BULLET_DAMAGE = 20;
const FIRE_COOLDOWN_MS = 260;
const PLAYER_TIMEOUT_MS = 30000;
const ROOM_TIMEOUT_MS = 30 * 60 * 1000;

const colors = ["#ff5d73", "#4dd3a6", "#ffd166", "#5e9bff", "#b879ff"];
const rooms = new Map();

function now() {
  return Date.now();
}

function randomId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return crypto.randomBytes(16).toString("hex");
}

function randomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  do {
    code = "";
    for (let i = 0; i < 5; i += 1) {
      code += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
  } while (rooms.has(code));
  return code;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function sanitizeName(name) {
  const clean = String(name || "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 18);
  return clean || "Player " + (Math.floor(Math.random() * 90) + 10);
}

function spawnPoint() {
  return {
    x: Math.round(PLAYER_RADIUS + Math.random() * (ARENA.width - PLAYER_RADIUS * 2)),
    y: Math.round(PLAYER_RADIUS + Math.random() * (ARENA.height - PLAYER_RADIUS * 2))
  };
}

function activePlayers(room) {
  const cutoff = now() - PLAYER_TIMEOUT_MS;
  return Array.from(room.players.values()).filter(function (player) {
    return player.lastSeen >= cutoff;
  });
}

function createPlayer(room, name, isHost) {
  const point = spawnPoint();
  const player = {
    id: randomId(),
    name: sanitizeName(name),
    color: colors[room.players.size % colors.length],
    x: point.x,
    y: point.y,
    aimX: 1,
    aimY: 0,
    hp: 100,
    score: 0,
    kills: 0,
    deaths: 0,
    cooldownUntil: 0,
    shieldUntil: now() + 1500,
    lastSeen: now(),
    isHost: isHost,
    input: {
      up: false,
      down: false,
      left: false,
      right: false,
      fire: false,
      aimX: 1,
      aimY: 0
    }
  };
  room.players.set(player.id, player);
  return player;
}

function pushEvent(room, text) {
  room.events.unshift({ id: randomId(), text: text, at: now() });
  room.events = room.events.slice(0, 6);
}

function createRoom(name) {
  const code = randomCode();
  const room = {
    code: code,
    createdAt: now(),
    updatedAt: now(),
    lastTick: now(),
    players: new Map(),
    bullets: [],
    events: []
  };
  rooms.set(code, room);
  const player = createPlayer(room, name, true);
  pushEvent(room, player.name + " created the room");
  return { room: room, player: player };
}

function roomSnapshot(room, playerId) {
  const onlineCutoff = now() - PLAYER_TIMEOUT_MS;
  const players = Array.from(room.players.values()).map(function (player) {
    return {
      id: player.id,
      name: player.name,
      color: player.color,
      x: Math.round(player.x),
      y: Math.round(player.y),
      aimX: player.aimX,
      aimY: player.aimY,
      hp: Math.max(0, Math.round(player.hp)),
      score: player.score,
      kills: player.kills,
      deaths: player.deaths,
      isHost: player.isHost,
      online: player.lastSeen >= onlineCutoff,
      shield: player.shieldUntil > now()
    };
  });
  const leaderboard = players.slice().sort(function (a, b) {
    return b.score - a.score || b.kills - a.kills;
  });
  return {
    code: room.code,
    arena: ARENA,
    maxPlayers: MAX_PLAYERS,
    playerCount: activePlayers(room).length,
    me: playerId,
    players: players,
    bullets: room.bullets.map(function (bullet) {
      return {
        id: bullet.id,
        x: Math.round(bullet.x),
        y: Math.round(bullet.y),
        color: bullet.color
      };
    }),
    leaderboard: leaderboard,
    events: room.events
  };
}

function normalizeAim(input) {
  const aimX = Number(input.aimX);
  const aimY = Number(input.aimY);
  const length = Math.hypot(aimX, aimY);
  if (!Number.isFinite(length) || length < 0.01) return null;
  return { x: aimX / length, y: aimY / length };
}

function updateRooms() {
  const time = now();
  for (const room of rooms.values()) {
    const dt = Math.min(0.05, (time - room.lastTick) / 1000);
    room.lastTick = time;
    tickRoom(room, dt, time);
  }
  cleanupRooms(time);
}

function tickRoom(room, dt, time) {
  for (const player of room.players.values()) {
    if (player.lastSeen < time - PLAYER_TIMEOUT_MS) continue;

    const input = player.input || {};
    const xDirection = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const yDirection = (input.down ? 1 : 0) - (input.up ? 1 : 0);
    const movementLength = Math.hypot(xDirection, yDirection) || 1;

    player.x = clamp(
      player.x + (xDirection / movementLength) * PLAYER_SPEED * dt,
      PLAYER_RADIUS,
      ARENA.width - PLAYER_RADIUS
    );
    player.y = clamp(
      player.y + (yDirection / movementLength) * PLAYER_SPEED * dt,
      PLAYER_RADIUS,
      ARENA.height - PLAYER_RADIUS
    );

    const aim = normalizeAim(input);
    if (aim) {
      player.aimX = aim.x;
      player.aimY = aim.y;
    }

    if (input.fire && time >= player.cooldownUntil) {
      player.cooldownUntil = time + FIRE_COOLDOWN_MS;
      room.bullets.push({
        id: randomId(),
        ownerId: player.id,
        color: player.color,
        x: player.x + player.aimX * 26,
        y: player.y + player.aimY * 26,
        vx: player.aimX * BULLET_SPEED,
        vy: player.aimY * BULLET_SPEED,
        ttl: 0.95
      });
    }
  }

  for (const bullet of room.bullets) {
    bullet.x += bullet.vx * dt;
    bullet.y += bullet.vy * dt;
    bullet.ttl -= dt;

    if (
      bullet.x < -BULLET_RADIUS ||
      bullet.x > ARENA.width + BULLET_RADIUS ||
      bullet.y < -BULLET_RADIUS ||
      bullet.y > ARENA.height + BULLET_RADIUS
    ) {
      bullet.ttl = 0;
      continue;
    }

    for (const target of room.players.values()) {
      if (target.id === bullet.ownerId) continue;
      if (target.lastSeen < time - PLAYER_TIMEOUT_MS) continue;
      if (target.shieldUntil > time) continue;

      const hitDistance = PLAYER_RADIUS + BULLET_RADIUS;
      if (Math.hypot(target.x - bullet.x, target.y - bullet.y) > hitDistance) continue;

      const shooter = room.players.get(bullet.ownerId);
      bullet.ttl = 0;
      target.hp -= BULLET_DAMAGE;
      if (shooter) shooter.score += 10;

      if (target.hp <= 0) {
        if (shooter) {
          shooter.score += 60;
          shooter.kills += 1;
          pushEvent(room, shooter.name + " defeated " + target.name);
        }
        target.deaths += 1;
        respawn(target);
      }
      break;
    }
  }

  room.bullets = room.bullets.filter(function (bullet) {
    return bullet.ttl > 0;
  });
}

function respawn(player) {
  const point = spawnPoint();
  player.x = point.x;
  player.y = point.y;
  player.hp = 100;
  player.shieldUntil = now() + 1400;
  player.input.fire = false;
}

function cleanupRooms(time) {
  for (const [code, room] of rooms.entries()) {
    for (const [playerId, player] of room.players.entries()) {
      if (player.lastSeen < time - ROOM_TIMEOUT_MS) {
        room.players.delete(playerId);
      }
    }

    if (room.players.size === 0 || room.updatedAt < time - ROOM_TIMEOUT_MS) {
      rooms.delete(code);
    }
  }
}

function readJson(request) {
  return new Promise(function (resolve, reject) {
    let body = "";
    request.on("data", function (chunk) {
      body += chunk;
      if (body.length > 32000) {
        request.destroy();
        reject(new Error("Request body too large"));
      }
    });
    request.on("end", function () {
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(error);
      }
    });
    request.on("error", reject);
  });
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

function notFound(response) {
  sendJson(response, 404, { error: "Not found" });
}

function publicBaseUrl(request) {
  const forwardedProto = request.headers["x-forwarded-proto"];
  const forwardedHost = request.headers["x-forwarded-host"];
  const proto = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
  const host = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost;
  const protocol = proto || (request.socket.encrypted ? "https" : "http");
  return protocol + "://" + (host || request.headers.host || "localhost:" + PORT);
}

function getLanUrls() {
  const urls = ["http://localhost:" + PORT];
  for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const item of interfaces || []) {
      if (item.family === "IPv4" && !item.internal) {
        urls.push("http://" + item.address + ":" + PORT);
      }
    }
  }
  return urls;
}

function getPublicUrls(request) {
  const urls = [publicBaseUrl(request)];
  for (const url of getLanUrls()) {
    if (!urls.includes(url)) urls.push(url);
  }
  return urls;
}

async function handleApi(request, response, url) {
  try {
    if (request.method === "GET" && url.pathname === "/api/health") {
      sendJson(response, 200, {
        ok: true,
        rooms: rooms.size,
        players: Array.from(rooms.values()).reduce(function (total, room) {
          return total + activePlayers(room).length;
        }, 0)
      });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/info") {
      sendJson(response, 200, {
        maxPlayers: MAX_PLAYERS,
        arena: ARENA,
        urls: getPublicUrls(request)
      });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/create") {
      const body = await readJson(request);
      const created = createRoom(body.name);
      sendJson(response, 201, {
        code: created.room.code,
        playerId: created.player.id,
        state: roomSnapshot(created.room, created.player.id)
      });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/join") {
      const body = await readJson(request);
      const code = String(body.code || "").trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        sendJson(response, 404, { error: "Room code was not found." });
        return;
      }

      const currentPlayers = activePlayers(room);
      if (currentPlayers.length >= MAX_PLAYERS) {
        sendJson(response, 409, { error: "This room is already full." });
        return;
      }

      const player = createPlayer(room, body.name, false);
      room.updatedAt = now();
      pushEvent(room, player.name + " joined");
      sendJson(response, 200, {
        code: room.code,
        playerId: player.id,
        state: roomSnapshot(room, player.id)
      });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/input") {
      const body = await readJson(request);
      const room = rooms.get(String(body.code || "").trim().toUpperCase());
      const player = room && room.players.get(String(body.playerId || ""));
      if (!room || !player) {
        sendJson(response, 404, { error: "Room or player was not found." });
        return;
      }

      const input = body.input || {};
      player.input = {
        up: Boolean(input.up),
        down: Boolean(input.down),
        left: Boolean(input.left),
        right: Boolean(input.right),
        fire: Boolean(input.fire),
        aimX: Number(input.aimX) || player.aimX,
        aimY: Number(input.aimY) || player.aimY
      };
      player.lastSeen = now();
      room.updatedAt = now();
      sendJson(response, 200, { ok: true });
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/leave") {
      const body = await readJson(request);
      const room = rooms.get(String(body.code || "").trim().toUpperCase());
      if (room) {
        const player = room.players.get(String(body.playerId || ""));
        if (player) pushEvent(room, player.name + " left");
        room.players.delete(String(body.playerId || ""));
        room.updatedAt = now();
      }
      sendJson(response, 200, { ok: true });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/state") {
      const code = String(url.searchParams.get("code") || "").trim().toUpperCase();
      const playerId = String(url.searchParams.get("playerId") || "");
      const room = rooms.get(code);
      const player = room && room.players.get(playerId);
      if (!room || !player) {
        sendJson(response, 404, { error: "Room or player was not found." });
        return;
      }
      player.lastSeen = now();
      room.updatedAt = now();
      sendJson(response, 200, roomSnapshot(room, playerId));
      return;
    }

    notFound(response);
  } catch (error) {
    sendJson(response, 400, { error: error.message || "Bad request" });
  }
}

function serveStatic(request, response, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/") pathname = "/index.html";
  const requested = path.normalize(path.join(PUBLIC_DIR, pathname));

  if (!requested.startsWith(PUBLIC_DIR)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  fs.readFile(requested, function (error, data) {
    if (error) {
      fs.readFile(path.join(PUBLIC_DIR, "index.html"), function (indexError, indexData) {
        if (indexError) {
          response.writeHead(404);
          response.end("Not found");
          return;
        }
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        response.end(indexData);
      });
      return;
    }

    const extension = path.extname(requested);
    const types = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8"
    };
    response.writeHead(200, {
      "Content-Type": types[extension] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    response.end(data);
  });
}

const server = http.createServer(function (request, response) {
  const url = new URL(request.url, "http://" + (request.headers.host || "localhost"));
  if (request.method === "GET" && url.pathname === "/health") {
    sendJson(response, 200, { ok: true });
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    handleApi(request, response, url);
    return;
  }
  serveStatic(request, response, url);
});

setInterval(updateRooms, 1000 / 30);

server.listen(PORT, HOST, function () {
  const urls = getLanUrls();
  console.log("Multiplayer Arena is running.");
  for (const url of urls) console.log("- " + url);
});


globalThis.__arenaServer = server;
export { server };
