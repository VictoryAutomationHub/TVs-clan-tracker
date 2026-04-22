import { getClan, getClanLeaderboard } from "./api.js";
import { supabase } from "./supabase.js";
import { getUsername } from "./roblox.js";

const CLAN_ID = "GSTG";
const INTERVAL = 60000;
const ROLLING_WINDOW_MINUTES = 5;
const ROLLING_WINDOW_MS = ROLLING_WINDOW_MINUTES * 60 * 1000;
const NEARBY_REFRESH_MS = 30 * 60 * 1000;
const NEARBY_CLAN_COUNT = 6;

let running = false;
let timer = null;
let inFlight = false;

let trackedClanNames = [CLAN_ID];
let lastNearbyRefresh = 0;
let trackedBattleKey = null;

function detectActiveBattle(clan) {
  const battles = clan?.Battles || {};
  const entries = Object.entries(battles);

  if (entries.length === 0) {
    return { key: null, battle: null };
  }

  const activeCandidates = entries.filter(
    ([, battle]) => battle && battle.ProcessedAwards === false
  );

  if (activeCandidates.length > 0) {
    activeCandidates.sort(
      (a, b) => (Number(b[1]?.Points) || 0) - (Number(a[1]?.Points) || 0)
    );

    return {
      key: activeCandidates[0][0],
      battle: activeCandidates[0][1],
    };
  }

  entries.sort(
    (a, b) => (Number(b[1]?.Points) || 0) - (Number(a[1]?.Points) || 0)
  );

  return {
    key: entries[0][0],
    battle: entries[0][1],
  };
}

function scheduleNext(pushUpdate) {
  timer = setTimeout(() => {
    collectOnce(pushUpdate);
  }, INTERVAL);
}

async function getBattleHistoryMap(activeBattleKey) {
  const historyMap = new Map();

  const { data, error } = await supabase
    .from("member_history")
    .select("user_id, points, created_at")
    .eq("battle_key", activeBattleKey)
    .order("created_at", { ascending: false })
    .limit(1000);

  if (error) {
    console.log("❌ Battle history lookup error:", error.message);
    return historyMap;
  }

  for (const row of data || []) {
    const userId = String(row.user_id);
    const parsedTime = Date.parse(row.created_at);

    if (!Number.isFinite(parsedTime)) {
      console.log("⚠️ Bad created_at value:", row.created_at);
      continue;
    }

    if (!historyMap.has(userId)) {
      historyMap.set(userId, []);
    }

    historyMap.get(userId).push({
      points: Number(row.points || 0),
      time: parsedTime,
    });
  }

  for (const [userId, samples] of historyMap.entries()) {
    samples.sort((a, b) => a.time - b.time);
    historyMap.set(userId, samples);
  }

  return historyMap;
}

function getRollingRate(samples, currentPoints, now) {
  if (!samples || samples.length === 0) {
    return {
      ppm: 0,
      pph: 0,
      base: null,
      diffPoints: 0,
      diffTimeMin: 0,
    };
  }

  const windowStart = now - ROLLING_WINDOW_MS;
  let base = samples.find((s) => s.time >= windowStart);

  if (!base) {
    base = samples[samples.length - 1];
  }

  if (!base) {
    return {
      ppm: 0,
      pph: 0,
      base: null,
      diffPoints: 0,
      diffTimeMin: 0,
    };
  }

  const diffPoints = currentPoints - base.points;
  const diffTimeMin = (now - base.time) / 60000;

  if (!Number.isFinite(diffTimeMin) || diffTimeMin <= 0) {
    return {
      ppm: 0,
      pph: 0,
      base,
      diffPoints,
      diffTimeMin,
    };
  }

  const ppm = diffPoints / diffTimeMin;
  const pph = ppm * 60;

  return {
    ppm: Number.isFinite(ppm) ? ppm : 0,
    pph: Number.isFinite(pph) ? pph : 0,
    base,
    diffPoints,
    diffTimeMin,
  };
}

function pickNearestClans(leaderboard, targetName, count) {
  const target = leaderboard.find((c) => c.Name === targetName);
  if (!target) return [];

  return leaderboard
    .filter((c) => c.Name !== targetName)
    .map((c) => ({
      ...c,
      gap: Math.abs(Number(c.Points || 0) - Number(target.Points || 0)),
    }))
    .sort((a, b) => a.gap - b.gap)
    .slice(0, count);
}

async function refreshTrackedClansIfNeeded(activeBattleKey, leaderboard, now) {
  const shouldRefresh =
    trackedClanNames.length <= 1 ||
    trackedBattleKey !== activeBattleKey ||
    now - lastNearbyRefresh >= NEARBY_REFRESH_MS;

  if (!shouldRefresh) {
    return;
  }

  const nearest = pickNearestClans(leaderboard, CLAN_ID, NEARBY_CLAN_COUNT);
  trackedClanNames = [CLAN_ID, ...nearest.map((c) => c.Name)];
  trackedBattleKey = activeBattleKey;
  lastNearbyRefresh = now;

  console.log("🏁 Refreshed tracked clans:", trackedClanNames.join(", "));
}

async function collectOnce(pushUpdate) {
  if (inFlight) {
    console.log("⏳ Previous collection still running, skipping overlap...");
    scheduleNext(pushUpdate);
    return;
  }

  inFlight = true;

  try {
    const clan = await getClan(CLAN_ID);
    if (!clan) {
      console.log("⚠️ No clan data returned");
      return;
    }

    const now = Date.now();
    const members = clan.Members || [];

    const { key: activeBattleKey, battle: activeBattle } = detectActiveBattle(clan);

    if (!activeBattle) {
      console.log("⚠️ No battle found on clan data");
      return;
    }

    console.log(`🎯 Active battle: ${activeBattleKey}`);

    const contributions = activeBattle.PointContributions || [];
    const contributionMap = {};

    for (const c of contributions) {
      contributionMap[c.UserID] = Number(c.Points || 0);
    }

    const battleHistoryMap = await getBattleHistoryMap(activeBattleKey);

    const processed = await Promise.all(
      members.map(async (m) => {
        const user_id = m.UserID;
        const username = await getUsername(user_id);
        const currentPoints = Number(contributionMap[user_id] ?? 0);

        const samples = battleHistoryMap.get(String(user_id)) || [];
        const {
          ppm,
          pph,
          base,
          diffPoints,
          diffTimeMin,
        } = getRollingRate(samples, currentPoints, now);

        if (base) {
          console.log(
            `👤 ${username} | base=${base.points} current=${currentPoints} diff=${diffPoints} mins=${diffTimeMin.toFixed(2)} rolling${ROLLING_WINDOW_MINUTES}m ppm=${ppm.toFixed(2)} pph=${pph.toFixed(2)}`
          );
        } else {
          console.log(`🆕 ${username} | first sample | points=${currentPoints}`);
        }

        return {
          user_id,
          username,
          points: currentPoints,
          ppm,
          pph,
          battle_key: activeBattleKey,
        };
      })
    );

    if (processed.length > 0) {
      const historyRows = processed.map((m) => ({
        user_id: m.user_id,
        username: m.username,
        points: m.points,
        ppm: m.ppm,
        pph: m.pph,
        battle_key: m.battle_key,
      }));

      const { error: insertHistoryError } = await supabase
        .from("member_history")
        .insert(historyRows);

      if (insertHistoryError) {
        console.log("❌ History insert error:", insertHistoryError.message);
      }
    }

    // ---------------------------
    // CLAN SNAPSHOTS FOR GSTG + 6 NEAREST
    // ---------------------------
    const leaderboard = await getClanLeaderboard(1, 100);

    if (leaderboard.length > 0) {
      await refreshTrackedClansIfNeeded(activeBattleKey, leaderboard, now);

      const trackedRows = leaderboard.filter((c) =>
        trackedClanNames.includes(c.Name)
      );

      if (trackedRows.length > 0) {
        const clanRows = trackedRows.map((c) => ({
          clan_name: c.Name,
          points: Number(c.Points || 0),
          members: Number(c.Members || 0),
          battle_key: activeBattleKey,
        }));

        const { error: clanInsertError } = await supabase
          .from("clan_snapshots")
          .insert(clanRows);

        if (clanInsertError) {
          console.log("❌ Clan insert error:", clanInsertError.message);
        }

        const gstgSnapshot = trackedRows.find((c) => c.Name === CLAN_ID);

        if (gstgSnapshot) {
          console.log("📸 Snapshot:", {
            name: gstgSnapshot.Name,
            points: Number(gstgSnapshot.Points || 0),
            members: Number(gstgSnapshot.Members || 0),
            battle: activeBattleKey,
          });

          if (typeof pushUpdate === "function") {
            pushUpdate({
              clan: {
                name: gstgSnapshot.Name,
                points: Number(gstgSnapshot.Points || 0),
                members: Number(gstgSnapshot.Members || 0),
                battle: activeBattleKey,
              },
              members: processed,
            });
          }
        }
      }
    } else {
      // fallback: still push GSTG if leaderboard fetch fails
      const snapshot = {
        name: clan.Name,
        points: Number(activeBattle.Points ?? 0),
        members: members.length,
        battle: activeBattleKey,
      };

      console.log("📸 Snapshot:", snapshot);

      const { error: clanInsertError } = await supabase
        .from("clan_snapshots")
        .insert([
          {
            clan_name: snapshot.name,
            points: snapshot.points,
            members: snapshot.members,
            battle_key: snapshot.battle,
          },
        ]);

      if (clanInsertError) {
        console.log("❌ Clan insert error:", clanInsertError.message);
      }

      if (typeof pushUpdate === "function") {
        pushUpdate({
          clan: snapshot,
          members: processed,
        });
      }
    }
  } catch (err) {
    console.log("❌ Collector error:", err.message);
  } finally {
    inFlight = false;

    if (running) {
      scheduleNext(pushUpdate);
    }
  }
}

export function startCollector(pushUpdate) {
  if (running) return;

  running = true;
  console.log("🚀 TVs-Clan-Tracker Collector started...");

  collectOnce(pushUpdate);
}