// server.js (v2: lobby + start + max players + round timer + rematch)
import http from "http";
import { WebSocketServer } from "ws";
import { randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import url from "url";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");

function serveFile(res, filePath, contentType) {
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end("Not found"); return; }
    res.writeHead(200, { "Content-Type": contentType });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://${req.headers.host}`);
  const p = u.pathname;

  if (p === "/" || p === "/screen") return serveFile(res, path.join(PUBLIC_DIR, "screen.html"), "text/html; charset=utf-8");
  if (p === "/controller" ) return serveFile(res, path.join(PUBLIC_DIR, "controller.html"), "text/html; charset=utf-8");
  if (p === "/screen.html") return serveFile(res, path.join(PUBLIC_DIR, "screen.html"), "text/html; charset=utf-8");
  if (p === "/controller.html") return serveFile(res, path.join(PUBLIC_DIR, "controller.html"), "text/html; charset=utf-8");

  const safe = p.replace(/\.\./g, "");
  const full = path.join(PUBLIC_DIR, safe);
  if (full.startsWith(PUBLIC_DIR) && fs.existsSync(full) && fs.statSync(full).isFile()) {
    const ext = path.extname(full).toLowerCase();
    const ct = ({
      ".js":"text/javascript; charset=utf-8",
      ".css":"text/css; charset=utf-8",
      ".png":"image/png",
      ".jpg":"image/jpeg",
      ".jpeg":"image/jpeg",
      ".svg":"image/svg+xml",
      ".webp":"image/webp",
      ".ico":"image/x-icon"
    })[ext] || "application/octet-stream";
    return serveFile(res, full, ct);
  }

  res.writeHead(404);
  res.end("Not found");
});

const wss = new WebSocketServer({ server });

/**
 * rooms[roomCode] = {
 *   screenWs: WebSocket|null,
 *   players: [{ id, name, ws, score, effects }],
 *   maxPlayers: 8,
 *   started: false,
 *   roundTimeSec: 45,
 *   roundEndsAt: 0,
 *   turnIndex: 0,
 *   game: { x, w, speed, baseSpeed, dir, level, blocks, wind, freezeUntil }
 * }
 */
const rooms = new Map();

function makeRoomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code;
}
function send(ws, obj) { if (ws?.readyState === 1) ws.send(JSON.stringify(obj)); }
function broadcast(room, obj) {
  if (!room) return;
  send(room.screenWs, obj);
  room.players.forEach(p => send(p.ws, obj));
}

function initGame() {
  return {
    level: 0,
    x: 120,
    w: 180,
    speed: 2.2,
    baseSpeed: 2.2,
    dir: 1,
    wind: 0,
    freezeUntil: 0,
    blocks: [{ x: 120, w: 180, y: 380 }],
  };
}

function defaultEffects() {
  return {
    shrinkNext: false,
    windNext: false,
    freezeNext: false,
    doubleDropNext: false,
    speedUpNext: false
  };
}

function getPublicRoomState(room) {
  const g = room.game;
  return {
    started: room.started,
    maxPlayers: room.maxPlayers,
    roundTimeSec: room.roundTimeSec,
    roundEndsAt: room.roundEndsAt,
    players: room.players.map(p => ({ id: p.id, name: p.name, score: p.score })),
    turnPlayerId: room.players[room.turnIndex]?.id ?? null,
    game: room.started ? {
      level: g.level,
      x: g.x, w: g.w,
      blocks: g.blocks,
      wind: g.wind,
      freezeUntil: g.freezeUntil
    } : null
  };
}

function tickRoom(room) {
  if (!room?.started) return;
  if (!room?.game) return;

  const now = Date.now();
  if (room.roundEndsAt && now >= room.roundEndsAt) {
    const last = room.players[room.turnIndex]?.name ?? "—";
    resetRound(room, "time_up", last);
    return;
  }

  const g = room.game;
  const frozen = now < g.freezeUntil;
  const speed = frozen ? 0 : g.speed;

  g.x += (speed * g.dir) + g.wind;

  if (g.x < 10) { g.x = 10; g.dir = 1; }
  if (g.x + g.w > 390) { g.x = 390 - g.w; g.dir = -1; }
}

setInterval(() => {
  for (const room of rooms.values()) {
    tickRoom(room);
    broadcast(room, { type: "state", room: getPublicRoomState(room) });
  }
}, 50);

function applyTurnEffects(room) {
  const player = room.players[room.turnIndex];
  const g = room.game;
  if (!player) return;

  g.wind = 0;
  g.speed = g.baseSpeed;

  const eff = player.effects;

  if (eff.speedUpNext) {
    g.speed = Math.min(6, g.baseSpeed * 1.6);
    eff.speedUpNext = false;
    broadcast(room, { type: "effect_applied", to: player.name, kind: "speedUpNext" });
  }
  if (eff.shrinkNext) {
    g.w = Math.max(24, Math.floor(g.w * 0.82));
    eff.shrinkNext = false;
    broadcast(room, { type: "effect_applied", to: player.name, kind: "shrinkNext" });
  }
  if (eff.windNext) {
    g.wind = (Math.random() * 1.2 - 0.6);
    eff.windNext = false;
    broadcast(room, { type: "effect_applied", to: player.name, kind: "windNext" });
  }
  if (eff.freezeNext) {
    g.freezeUntil = Date.now() + 700;
    eff.freezeNext = false;
    broadcast(room, { type: "effect_applied", to: player.name, kind: "freezeNext" });
  }
}

function startNextTurn(room) {
  if (!room.started) return;
  const g = room.game;
  if (!room.players.length) return;

  g.x = 10;
  g.dir = 1;

  applyTurnEffects(room);

  const p = room.players[room.turnIndex];
  broadcast(room, { type: "turn", playerId: p.id, name: p.name });
}

function resetRound(room, reason, byName) {
  broadcast(room, { type: "round_end", reason, by: byName });

  room.game = initGame();
  room.roundEndsAt = Date.now() + room.roundTimeSec * 1000;

  room.turnIndex = room.players.length ? ((room.turnIndex + 1) % room.players.length) : 0;
  startNextTurn(room);
}

function grantRandomPerfectPower(room, byIndex) {
  if (room.players.length < 2) return null;

  const byPlayer = room.players[byIndex];
  const others = room.players.filter((_, i) => i !== byIndex);
  const target = others[Math.floor(Math.random() * others.length)];
  const targetEff = target.effects;

  const pool = ["shrinkNext", "windNext", "freezeNext", "doubleDropNext", "speedUpNext"];
  const kind = pool[Math.floor(Math.random() * pool.length)];

  targetEff[kind] = true;
  broadcast(room, { type: "powerup", by: byPlayer.name, to: target.name, kind });
  return { kind, to: target.name };
}

function drop(room, playerId) {
  if (!room.started) return;

  const g = room.game;
  const current = room.players[room.turnIndex];
  if (!current || current.id !== playerId) return;

  const prev = g.blocks[g.blocks.length - 1];
  const overlapLeft = Math.max(prev.x, g.x);
  const overlapRight = Math.min(prev.x + prev.w, g.x + g.w);
  const overlap = overlapRight - overlapLeft;

  if (overlap <= 0) return resetRound(room, "miss", current.name);

  const newY = 380 - (g.level + 1) * 18;
  const newBlock = { x: overlapLeft, w: overlap, y: newY };
  g.blocks.push(newBlock);
  g.level += 1;

  const ratio = overlap / prev.w;
  g.w = overlap;

  if (ratio >= 0.95) {
    current.score += 2;
    grantRandomPerfectPower(room, room.turnIndex);
  } else {
    current.score += 1;
  }

  if (g.w < 20) return resetRound(room, "too_thin", current.name);

  if (current.effects.doubleDropNext) {
    current.effects.doubleDropNext = false;
    broadcast(room, { type: "double_drop", player: current.name });
    startNextTurn(room);
    return;
  }

  room.turnIndex = (room.turnIndex + 1) % room.players.length;
  startNextTurn(room);
}

function startGame(room) {
  if (room.started) return;
  if (room.players.length < 2) {
    broadcast(room, { type: "error", message: "Need at least 2 players to start." });
    return;
  }
  room.started = true;
  room.game = initGame();
  room.turnIndex = 0;
  room.roundEndsAt = Date.now() + room.roundTimeSec * 1000;
  broadcast(room, { type: "game_started" });
  startNextTurn(room);
}

function rematch(room) {
  if (!room.players.length) return;
  room.started = true;
  room.game = initGame();
  room.turnIndex = 0;
  room.roundEndsAt = Date.now() + room.roundTimeSec * 1000;
  broadcast(room, { type: "rematch" });
  startNextTurn(room);
}

function updateSettings(room, settings) {
  const mp = Number(settings.maxPlayers);
  const rt = Number(settings.roundTimeSec);
  if (Number.isFinite(mp) && mp >= 2 && mp <= 8) room.maxPlayers = mp;
  if (Number.isFinite(rt) && rt >= 15 && rt <= 180) room.roundTimeSec = rt;
  broadcast(room, { type: "settings_updated", maxPlayers: room.maxPlayers, roundTimeSec: room.roundTimeSec });
}

wss.on("connection", (ws) => {
  const clientId = randomUUID();

  ws.on("message", (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    if (msg.type === "create_room") {
      let code = makeRoomCode();
      while (rooms.has(code)) code = makeRoomCode();

      const room = {
        screenWs: ws,
        players: [],
        maxPlayers: 8,
        started: false,
        roundTimeSec: 45,
        roundEndsAt: 0,
        turnIndex: 0,
        game: initGame(),
      };
      rooms.set(code, room);

      send(ws, { type: "room_created", roomCode: code });
      broadcast(room, { type: "state", room: getPublicRoomState(room) });
      return;
    }

    if (msg.type === "screen_action") {
      const code = (msg.roomCode || "").toUpperCase();
      const room = rooms.get(code);
      if (!room) return;

      if (msg.action === "start") return startGame(room);
      if (msg.action === "rematch") return rematch(room);
      if (msg.action === "settings") return updateSettings(room, msg.settings || {});
      return;
    }

    if (msg.type === "join_room") {
      const code = (msg.roomCode || "").toUpperCase();
      const room = rooms.get(code);
      if (!room) return send(ws, { type: "error", message: "Room not found" });

      if (room.players.length >= room.maxPlayers) {
        return send(ws, { type: "error", message: "Room is full" });
      }

      const name = (msg.name || "Player").slice(0, 12);
      const player = { id: clientId, name, ws, score: 0, effects: defaultEffects() };
      room.players.push(player);

      broadcast(room, { type: "player_joined", player: { id: player.id, name: player.name } });
      send(ws, { type: "joined", playerId: player.id, roomCode: code });
      broadcast(room, { type: "state", room: getPublicRoomState(room) });
      return;
    }

    if (msg.type === "drop") {
      const room = rooms.get((msg.roomCode || "").toUpperCase());
      if (!room) return;
      drop(room, msg.playerId);
      return;
    }
  });

  ws.on("close", () => {
    for (const [code, room] of rooms.entries()) {
      if (room.screenWs === ws) {
        broadcast(room, { type: "error", message: "Screen disconnected (room closed)" });
        rooms.delete(code);
        return;
      }
      const idx = room.players.findIndex(p => p.ws === ws);
      if (idx !== -1) {
        room.players.splice(idx, 1);

        if (!room.players.length) {
          room.started = false;
          room.roundEndsAt = 0;
        } else if (room.turnIndex >= room.players.length) {
          room.turnIndex = 0;
        }

        broadcast(room, { type: "player_left" });
        broadcast(room, { type: "state", room: getPublicRoomState(room) });
        return;
      }
    }
  });
});

server.listen(process.env.PORT || 8080, () => {
  console.log("Server running on port", process.env.PORT || 8080);
});
