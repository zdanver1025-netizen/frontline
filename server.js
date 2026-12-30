// Frontline auto-match: pairs an Allies player with an Axis player, then relays their messages.
const http = require('http');
const { WebSocketServer } = require('ws');
const web = http.createServer((q, r) => r.end('Frontline matchmaking is running'));
const wss = new WebSocketServer({ server: web, maxPayload: 256 * 1024 });
const waiting = { allies: [], axis: [] };
const other = f => (f === 'allies' ? 'axis' : 'allies');
const send = (ws, m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));

const rooms = new Map();
const clean = n => String(n || 'Player').replace(/[<>&"'`]/g, '').slice(0, 16) || 'Player';
// tell both people in a room what it looks like now
function show(room) {
  const names = { host: room.host.name, guest: room.guest ? room.guest.name : null };
  for (const [you, p] of [['host', room.host], ['guest', room.guest]])
    send(p, { type: 'room', code: room.code, you, names, faction: you === 'host' ? room.faction : other(room.faction), hostFaction: room.faction });
}
function custom(ws, m) {
  const room = ws.room;
  if (m.type === 'rooms')
    return send(ws, { type: 'rooms', list: [...rooms.values()].filter(x => !x.guest).slice(0, 20).map(x => ({ code: x.code, name: x.host.name, need: other(x.faction) })) });
  if (m.type === 'create') {
    leave(ws); ws.name = clean(m.name);
    let code; do code = String(1000 + Math.floor(Math.random() * 9000)); while (rooms.has(code));
    ws.room = { code, host: ws, guest: null, faction: m.faction === 'axis' ? 'axis' : 'allies', banned: new Set(), asked: null };
    rooms.set(code, ws.room); return show(ws.room);
  }
  if (m.type === 'join') {
    leave(ws); const x = rooms.get(String(m.code));
    if (!x || x.guest || x.banned.has(m.pid)) return send(ws, { type: 'error', text: !x ? 'Room not found.' : x.guest ? 'Room is full.' : 'You were removed from this room.' });
    ws.name = clean(m.name); ws.pid = m.pid; ws.room = x; x.guest = ws; return show(x);
  }
  if (!room || !room.guest) return;
  const mate = ws === room.host ? room.guest : room.host;
  if (m.type === 'swap') { room.asked = ws; send(mate, { type: 'swap_req', name: ws.name }); }
  else if (m.type === 'swap_ok' && room.asked === mate) { room.asked = null; room.faction = other(room.faction); show(room); }
  else if (m.type === 'swap_no' && room.asked === mate) { room.asked = null; send(mate, { type: 'swap_no' }); }
  else if (m.type === 'kick' && ws === room.host) {
    const g = room.guest; room.banned.add(g.pid); room.guest = null; g.room = null; room.asked = null;
    send(g, { type: 'error', text: 'The host removed you from the room.' }); show(room);
  } else if (m.type === 'start' && ws === room.host) {
    const g = room.guest; rooms.delete(room.code); ws.room = g.room = null; ws.peer = g; g.peer = ws;
    send(ws, { type: 'matched', faction: room.faction }); send(g, { type: 'matched', faction: other(room.faction) });
  }
}

function leave(ws) {
  const room = ws.room;
  if (room) {
    ws.room = null; room.asked = null;
    if (ws === room.host) { rooms.delete(room.code); if (room.guest) { room.guest.room = null; send(room.guest, { type: 'error', text: 'The host closed the room.' }); } }
    else { room.guest = null; show(room); }
  }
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
    else if (['rooms', 'create', 'join', 'swap', 'swap_ok', 'swap_no', 'kick', 'start'].includes(m.type)) custom(ws, m);
    else send(ws.peer, m);
  });
});

setInterval(() => wss.clients.forEach(ws => {
  if (!ws.alive) return ws.terminate();
  ws.alive = false; ws.ping();
}), 30000);

web.listen(process.env.PORT || 3000);
