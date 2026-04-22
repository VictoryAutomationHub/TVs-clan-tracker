import axios from "axios";

const BASE_URL = "https://ps99.biggamesapi.io/api";

export async function getClan(clanName) {
  try {
    const res = await axios.get(`${BASE_URL}/clan/${clanName}`);
    return res.data.data;
  } catch (err) {
    console.log("API error (getClan):", err.message);
    return null;
  }
}

export async function getClanLeaderboard(page = 1, pageSize = 100) {
  try {
    const res = await axios.get(`${BASE_URL}/clans`, {
      params: {
        page,
        pageSize,
        sort: "Points",
        sortOrder: "desc",
      },
    });

    return res.data?.data || [];
  } catch (err) {
    console.log("API error (getClanLeaderboard):", err.message);
    return [];
  }
}