const http = require("http");
const fs = require("fs");
const path = require("path");
const WebSocket = require("ws");

const PORT = Number(process.env.PORT || 3000);
const ADMIN_KEY = process.env.ADMIN_KEY || "change-this-admin-key";
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");
const DATA_DIR = path.join(ROOT, "data");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");
const startedAt = Date.now();

fs.mkdirSync(DATA_DIR, { recursive: true });
function loadHistory() {
  try {
    const value = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
    return Array.isArray(value) ? value.slice(0, 100) : [];
  } catch { return []; }
}
let history = loadHistory();
let roundNumber = history.reduce((max, item) => Math.max(max, Number(item.round) || 0), 0);
let currentRound = null;
let paused = false;
let loopTimer = null;
let tickTimer = null;

function saveHistory() {
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(history.slice(0, 100), null, 2));
}
function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}
function broadcast(data) {
  for (const client of wss.clients) send(client, data);
}
function crashPoint() {
  // Random virtual test value; unrelated to any real game or provider.
  const r = Math.random();
  if (r < 0.12) return Number((1 + Math.random() * 0.35).toFixed(2));
  return Number(Math.min(30, Math.exp(Math.random() * 1.35)).toFixed(2));
}
function publicState() {
  return {
    type: "snapshot",
    history,
    currentRound,
    paused,
    connectedUsers: wss.clients.size,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000)
  };
}
function startRound() {
  if (paused || currentRound) return;
  roundNumber += 1;
  const crashAt = crashPoint();
  const began = Date.now();
  currentRound = { round: roundNumber, status: "running", multiplier: 1, startedAt: began };
  broadcast({ type: "round_start", round: roundNumber, startedAt: began });
  tickTimer = setInterval(() => {
    if (paused) return;
    const elapsed = (Date.now() - began) / 1000;
    const multiplier = Number(Math.exp(elapsed * 0.19).toFixed(2));
    if (multiplier >= crashAt) {
      clearInterval(tickTimer);
      tickTimer = null;
      const result = { round: roundNumber, multiplier: crashAt, time: new Date().toISOString() };
      history.unshift(result);
      history = history.slice(0, 100);
      saveHistory();
      currentRound = null;
      broadcast({ type: "crash", result, history });
      scheduleRound(3500);
      return;
    }
    currentRound = { round: roundNumber, status: "running", multiplier, startedAt: began };
    broadcast({ type: "multiplier", round: roundNumber, multiplier });
  }, 100);
}
function scheduleRound(delay) {
  clearTimeout(loopTimer);
  if (!paused) loopTimer = setTimeout(startRound, delay);
}
function setPaused(value) {
  paused = value;
  if (paused) {
    clearTimeout(loopTimer);
    clearInterval(tickTimer);
    loopTimer = null;
    tickTimer = null;
    if (currentRound) {
      currentRound.status = "paused";
      broadcast({ type: "paused", currentRound });
    }
  } else if (currentRound && currentRound.status === "paused") {
    // Resume the same demo round from its current displayed multiplier.
    const began = Date.now();
    const startMultiplier = Number(currentRound.multiplier) || 1;
    const target = crashPoint();
    const round = currentRound.round;
    currentRound = { ...currentRound, status: "running", startedAt: began };
    broadcast({ type: "round_start", round, resumed: true });
    let value = startMultiplier;
    tickTimer = setInterval(() => {
      value = Number((value * 1.012).toFixed(2));
      if (value >= target) {
        clearInterval(tickTimer); tickTimer = null;
        const result = { round, multiplier: Number(value.toFixed(2)), time: new Date().toISOString() };
        history.unshift(result); history = history.slice(0, 100); saveHistory();
        currentRound = null; broadcast({ type: "crash", result, history });
        scheduleRound(3500);
      } else {
        currentRound = { round, status: "running", multiplier: value, startedAt: began };
        broadcast({ type: "multiplier", round, multiplier: value });
      }
    }, 150);
  } else {
    scheduleRound(800);
  }
  broadcast({ type: "server_state", paused });
}

function json(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 5000) reject(new Error("Request too large")); });
    req.on("end", () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch { reject(new Error("Invalid JSON")); }
    });
    req.on("error", reject);
  });
}
function authorized(req) {
  return req.headers["x-admin-key"] === ADMIN_KEY;
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === "/api/status" && req.method === "GET") {
    return json(res, 200, {
      connectedUsers: wss.clients.size,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      paused, currentRound, history: history.slice(0, 30)
    });
  }
  if (url.pathname.startsWith("/api/admin/")) {
    if (!authorized(req)) return json(res, 401, { error: "Unauthorized. Check your admin key." });
    if (url.pathname === "/api/admin/pause" && req.method === "POST") {
      setPaused(true); return json(res, 200, { ok: true, paused });
    }
    if (url.pathname === "/api/admin/resume" && req.method === "POST") {
      setPaused(false); return json(res, 200, { ok: true, paused });
    }
    if (url.pathname === "/api/admin/history" && req.method === "DELETE") {
      history = []; saveHistory(); broadcast({ type: "history", history });
      return json(res, 200, { ok: true, history });
    }
    return json(res, 404, { error: "Admin endpoint not found" });
  }

  const pathname = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.resolve(PUBLIC, "." + pathname);
  if (!filePath.startsWith(PUBLIC + path.sep) && filePath !== PUBLIC) {
    res.writeHead(403); return res.end("Forbidden");
  }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript" };
    res.writeHead(200, { "Content-Type": types[path.extname(filePath)] || "application/octet-stream" });
    res.end(data);
  });
});

const wss = new WebSocket.Server({ server });
wss.on("connection", ws => {
  send(ws, publicState());
  ws.on("close", () => broadcast({ type: "connections", connectedUsers: wss.clients.size }));
  broadcast({ type: "connections", connectedUsers: wss.clients.size });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Aviator Demo v2 running at http://localhost:${PORT}`);
  scheduleRound(1200);
});
