// npm run mcp:token -- <email>   Lets the MCP bridge act for this account. Safe while the app is running: it writes one file.
import "./env.ts";
import { config } from "../lib/env.ts";
import { writeToken } from "../lib/mcp/access.ts";
import { repo } from "../lib/store.ts";
const email = process.argv[2]?.trim().toLowerCase(), users = (await repo.read()).users;
const user = users.find(u => u.email === email) ?? (!email && users.length === 1 ? users[0] : undefined);
if (users.length && !user) { console.error("Usage: npm run mcp:token -- <email of an existing account>"); process.exit(1); }
const file = writeToken(user?.id ?? "local");
console.log(`Token saved in ${file} for ${user?.email ?? "the open demo"}. It is not shown, and any earlier token has stopped working.`);
if (!config().mcpEnabled) console.log("The connection is still off. Set MCP_ENABLED=true and MCP_MEDIA_DIRS=/folder/with/videos in .env.local, then restart the app.");
await repo.close();
