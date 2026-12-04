const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
const DATA = path.join(__dirname, "leaderboard.json");
app.use(express.static(path.join(__dirname, "public")));

let leaderboard = {};
try { leaderboard = JSON.parse(fs.readFileSync(DATA, "utf8")); } catch {}
function saveRanks() {
  fs.writeFile(DATA, JSON.stringify(leaderboard, null, 2), () => {});
}
const players = new Map();
const shots = [];
const ARENA = { width: 1600, height: 1000 };
const colors = ["#58b7e8","#f4b942","#df6b5f","#9b83df","#65c18c","#e58ab5"];

function safeName(s) {
  return String(s || "플레이어").replace(/[<>]/g, "").trim().slice(0, 12) || "플레이어";
}
function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}
function rankList() {
  return Object.entries(leaderboard)
    .sort((a,b) => (b[1].points || 0) - (a[1].points || 0))
    .slice(0, 50)
    .map(([name,v],i) => ({ rank:i+1, name, points:v.points||0, wins:v.wins||0, kills:v.kills||0 }));
}
function snapshot() {
  return {
    type:"state", arena:ARENA,
    players:[...players.values()].map(p => ({
      id:p.id, name:p.name, x:p.x, y:p.y, angle:p.angle, hp:p.hp,
      color:p.color, score:p.score, kills:p.kills
    })),
    shots:shots.map(s => ({x:s.x,y:s.y,angle:s.angle,owner:s.owner}))
  };
}
wss.on("connection", ws => {
  let id = Math.random().toString(36).slice(2,10);
  ws.on("message", raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === "join" && !players.has(id)) {
      const name = safeName(msg.name);
      // Keep names unique while connected.
      const used = [...players.values()].some(p => p.name.toLowerCase() === name.toLowerCase());
      if (used) { send(ws,{type:"error",message:"이미 사용 중인 닉네임입니다."}); return; }
      if (!leaderboard[name]) leaderboard[name] = {points:0,wins:0,kills:0};
      const p = {id, name, x:100+Math.random()*1400, y:100+Math.random()*800,
        angle:0, hp:100, color:colors[players.size%colors.length], score:leaderboard[name].points,
        kills:leaderboard[name].kills||0, keys:{}, lastShot:0, ws};
      players.set(id,p);
      send(ws,{type:"welcome",id,leaderboard:rankList()});
      return;
    }
    const p = players.get(id); if (!p) return;
    if (msg.type === "input") {
      p.keys = {
        up:!!msg.up, down:!!msg.down, left:!!msg.left, right:!!msg.right
      };
      if (Number.isFinite(msg.angle)) p.angle = msg.angle;
    }
    if (msg.type === "shoot" && Date.now()-p.lastShot > 350 && p.hp > 0) {
      p.lastShot = Date.now();
      shots.push({x:p.x+Math.cos(p.angle)*25,y:p.y+Math.sin(p.angle)*25,
        angle:p.angle,owner:id,life:90});
    }
  });
  ws.on("close", () => players.delete(id));
});

setInterval(() => {
  for (const p of players.values()) {
    if (p.hp <= 0) continue;
    const k=p.keys, speed=3.4;
    let dx=(k.right?1:0)-(k.left?1:0), dy=(k.down?1:0)-(k.up?1:0);
    const n=Math.hypot(dx,dy)||1;
    p.x=Math.max(24,Math.min(ARENA.width-24,p.x+dx/n*speed));
    p.y=Math.max(24,Math.min(ARENA.height-24,p.y+dy/n*speed));
  }
  for (const s of shots) {
    s.x+=Math.cos(s.angle)*9; s.y+=Math.sin(s.angle)*9; s.life--;
    for (const p of players.values()) {
      if (p.id===s.owner || p.hp<=0) continue;
      if (Math.hypot(p.x-s.x,p.y-s.y)<22) {
        p.hp-=25; s.life=0;
        if (p.hp<=0) {
          const killer=players.get(s.owner);
          if (killer) {
            killer.kills++; killer.score+=25;
            const rec=leaderboard[killer.name];
            rec.kills=(rec.kills||0)+1; rec.points=(rec.points||0)+25;
            saveRanks();
          }
          setTimeout(()=>{p.hp=100;p.x=100+Math.random()*1400;p.y=100+Math.random()*800;},1800);
        }
        break;
      }
    }
  }
  for(let i=shots.length-1;i>=0;i--) if(shots[i].life<=0) shots.splice(i,1);
  const state=JSON.stringify(snapshot());
  for(const p of players.values()) if(p.ws.readyState===WebSocket.OPEN)p.ws.send(state);
}, 50);

setInterval(() => {
  const data=JSON.stringify({type:"leaderboard",rows:rankList()});
  for(const p of players.values()) send(p.ws,JSON.parse(data));
}, 2000);

app.get("/health",(_,res)=>res.json({ok:true,players:players.size}));
server.listen(PORT,()=>console.log(`War Arena running on port ${PORT}`));
