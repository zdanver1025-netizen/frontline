// Frontline auto-match: pairs an Allies player with an Axis player, then relays their messages.
const http = require('http');
const { WebSocketServer } = require('ws');
const web = http.createServer((q, r) => r.end('Frontline matchmaking is running'));
const wss = new WebSocketServer({ server: web, maxPayload: 256 * 1024 });
const waiting = { allies: [], axis: [] };
const other = f => (f === 'allies' ? 'axis' : 'allies');
const send = (ws, m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));

function leave(ws) {
  for (const f in waiting) waiting[f] = waiting[f].filter(x => x !== ws);
  if (ws.peer) { send(ws.peer, { type: 'opponent_left' }); ws.peer.peer = null; ws.peer = null; }
}

wss.on('connection', ws => {
  ws.alive = true;
  ws.on('pong', () => (ws.alive = true));
  ws.on('error', () => {});
  ws.on('close', () => leave(ws));
  ws.on('message', data => {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m) return;
    if (m.type === 'search' && Object.hasOwn(waiting, m.faction)) {
      leave(ws);
      const foe = waiting[other(m.faction)].shift();
      if (!foe) { waiting[m.faction].push(ws); return send(ws, { type: 'searching' }); }
      ws.peer = foe; foe.peer = ws;
      // The player who waited longest runs the battle (host)
      send(foe, { type: 'matched', faction: other(m.faction), role: 'host' });
      send(ws, { type: 'matched', faction: m.faction, role: 'guest' });
    } else if (m.type === 'cancel') leave(ws);
    else send(ws.peer, m);
  });
});

setInterval(() => wss.clients.forEach(ws => {
  if (!ws.alive) return ws.terminate();
  ws.alive = false; ws.ping();
}), 30000);

web.listen(process.env.PORT || 3000);
