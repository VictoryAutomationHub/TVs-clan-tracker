import express from "express";
import http from "http";
import { Server } from "socket.io";
import path from "path";
import { fileURLToPath } from "url";

import { startCollector } from "./collector.js";
import { supabase } from "./supabase.js";

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(express.static("public"));

/* ---------------------------
   START COLLECTOR
----------------------------*/
startCollector((payload) => {
  io.emit("update", payload);
});

/* ---------------------------
   SOCKETS
----------------------------*/
io.on("connection", (socket) => {
  console.log("🟢 Viewer connected:", socket.id);
});

/* ---------------------------
   API
----------------------------*/
app.get("/api/leaderboard", async (req, res) => {
  const { data } = await supabase
    .from("member_snapshots")
    .select("*")
    .order("points", { ascending: false })
    .limit(200);

  res.json(data || []);
});

app.get("/api/clan", async (req, res) => {
  const { data } = await supabase
    .from("clan_snapshots")
    .select("*")
    .order("id", { ascending: false })
    .limit(1);

  res.json(data?.[0] || {});
});

/* ---------------------------
   START SERVER
----------------------------*/
const PORT = 3000;

server.listen(PORT, () => {
  console.log(`🚀 TVs-Clan-Tracker running on http://localhost:${PORT}`);
});