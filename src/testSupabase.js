import { supabase } from "./supabase.js";

async function test() {
  const { data, error } = await supabase
    .from("clan_snapshots")
    .select("*")
    .limit(1);

  if (error) {
    console.log("❌ Supabase error:", error.message);
  } else {
    console.log("✅ Supabase connected!");
    console.log("Data:", data);
  }
}

test();