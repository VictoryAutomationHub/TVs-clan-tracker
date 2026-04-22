import "dotenv/config";
import express from "express";
import http from "http";
import { Server } from "socket.io";
import { startCollector } from "./collector.js";
import { supabase } from "./supabase.js";

const CLAN_ID = "GSTG";

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

startCollector((payload) => {
  io.emit("update", payload);
});

io.on("connection", (socket) => {
  console.log("🟢 Viewer connected:", socket.id);
});

app.get("/api/clan", async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("clan_snapshots")
      .select("*")
      .eq("clan_name", CLAN_ID)
      .order("created_at", { ascending: false })
      .limit(1);

    if (error) {
      console.log("❌ /api/clan error:", error.message);
      return res.json({});
    }

    res.json(data?.[0] || {});
  } catch (err) {
    console.log("❌ /api/clan crash:", err.message);
    res.json({});
  }
});

app.get("/api/history/:userId", async (req, res) => {
  try {
    const { userId } = req.params;

    const { data, error } = await supabase
      .from("member_history")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .limit(300);

    if (error) {
      console.log("❌ /api/history error:", error.message);
      return res.json([]);
    }

    res.json(data || []);
  } catch (err) {
    console.log("❌ /api/history crash:", err.message);
    res.json([]);
  }
});

app.get("/api/leaderboard", async (req, res) => {
  try {
    const { data: latestClanRows, error: clanError } = await supabase
      .from("clan_snapshots")
      .select("battle_key")
      .eq("clan_name", CLAN_ID)
      .order("created_at", { ascending: false })
      .limit(1);

    if (clanError) {
      console.log("❌ /api/leaderboard clan lookup error:", clanError.message);
      return res.json([]);
    }

    const latestBattleKey = latestClanRows?.[0]?.battle_key;
    if (!latestBattleKey) {
      return res.json([]);
    }

    const { data, error } = await supabase
      .from("member_history")
      .select("*")
      .eq("battle_key", latestBattleKey)
      .order("created_at", { ascending: false })
      .limit(1000);

    if (error) {
      console.log("❌ /api/leaderboard history error:", error.message);
      return res.json([]);
    }

    const latestPerUser = new Map();

    for (const row of data || []) {
      if (!latestPerUser.has(row.user_id)) {
        latestPerUser.set(row.user_id, row);
      }
    }

    const leaderboard = Array.from(latestPerUser.values()).sort(
      (a, b) => Number(b.points || 0) - Number(a.points || 0)
    );

    res.json(leaderboard);
  } catch (err) {
    console.log("❌ /api/leaderboard crash:", err.message);
    res.json([]);
  }
});

app.get("/api/clan-race", async (req, res) => {
  try {
    const { data: latestGstgRows, error: latestError } = await supabase
      .from("clan_snapshots")
      .select("battle_key, points")
      .eq("clan_name", CLAN_ID)
      .order("created_at", { ascending: false })
      .limit(1);

    if (latestError) {
      console.log("❌ /api/clan-race latest GSTG error:", latestError.message);
      return res.json({ battle_key: null, clans: [] });
    }

    const latestBattleKey = latestGstgRows?.[0]?.battle_key;
    if (!latestBattleKey) {
      return res.json({ battle_key: null, clans: [] });
    }

    const { data: rows, error: rowsError } = await supabase
      .from("clan_snapshots")
      .select("*")
      .eq("battle_key", latestBattleKey)
      .order("created_at", { ascending: false })
      .limit(5000);

    if (rowsError) {
      console.log("❌ /api/clan-race rows error:", rowsError.message);
      return res.json({ battle_key: latestBattleKey, clans: [] });
    }

    const latestPerClan = new Map();

    for (const row of rows || []) {
      if (!latestPerClan.has(row.clan_name)) {
        latestPerClan.set(row.clan_name, row);
      }
    }

    const gstgLatest = latestPerClan.get(CLAN_ID);
    if (!gstgLatest) {
      return res.json({ battle_key: latestBattleKey, clans: [] });
    }

    const nearest = Array.from(latestPerClan.values())
      .filter((row) => row.clan_name !== CLAN_ID)
      .map((row) => ({
        ...row,
        gap: Math.abs(Number(row.points || 0) - Number(gstgLatest.points || 0)),
      }))
      .sort((a, b) => a.gap - b.gap)
      .slice(0, 6);

    const selectedNames = new Set([CLAN_ID, ...nearest.map((r) => r.clan_name)]);

    const grouped = new Map();

    for (const row of (rows || []).slice().reverse()) {
      if (!selectedNames.has(row.clan_name)) continue;

      if (!grouped.has(row.clan_name)) {
        grouped.set(row.clan_name, []);
      }

      grouped.get(row.clan_name).push({
        created_at: row.created_at,
        points: Number(row.points || 0),
        members: Number(row.members || 0),
      });
    }

    const clans = Array.from(grouped.entries()).map(([name, history]) => ({
      name,
      is_target: name === CLAN_ID,
      history,
    }));

    res.json({
      battle_key: latestBattleKey,
      clans,
    });
  } catch (err) {
    console.log("❌ /api/clan-race crash:", err.message);
    res.json({ battle_key: null, clans: [] });
  }
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, () => {
  console.log(`🚀 TVs Clan Tracker running on http://localhost:${PORT}`);
});