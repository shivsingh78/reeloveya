// npm run user:add -- <email> <editor|approver>   (password is generated, or set USER_PASSWORD)
import "./env.ts";
import { randomBytes } from "node:crypto";
import { addUser } from "../lib/auth.ts";
import { repo } from "../lib/store.ts";
const [email, role] = process.argv.slice(2);
if (!email || !role) { console.error("Usage: npm run user:add -- <email> <editor|approver>"); process.exit(1); }
const password = process.env.USER_PASSWORD || randomBytes(12).toString("base64url");
await addUser(email, password, role as "editor" | "approver");
console.log(`${role}: ${email}${process.env.USER_PASSWORD ? "" : `\npassword (shown once): ${password}`}`);
await repo.close();
