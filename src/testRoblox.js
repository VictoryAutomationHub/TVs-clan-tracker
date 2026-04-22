import { getUsername } from "./roblox.js";

const testId = 116297238;

const name = await getUsername(testId);

console.log("Username:", name);