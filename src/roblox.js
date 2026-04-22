import axios from "axios";

const cache = new Map();

/**
 * Convert Roblox UserID → Username (with caching)
 */
export async function getUsername(userId) {
  if (!userId) return "Unknown";

  // cache hit
  if (cache.has(userId)) {
    return cache.get(userId);
  }

  try {
    const res = await axios.post(
      "https://users.roblox.com/v1/users",
      { userIds: [userId] }
    );

    const name =
      res.data?.data?.[0]?.name ||
      `User_${userId}`;

    cache.set(userId, name);

    return name;

  } catch (err) {
    console.log("⚠️ Username fetch failed:", userId);
    return `User_${userId}`;
  }
}