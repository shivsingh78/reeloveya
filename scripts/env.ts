// Command-line scripts read the same env files as Next, without overriding the shell.
import { existsSync } from "node:fs";
for (const f of [".env.local", ".env"]) if (existsSync(f)) process.loadEnvFile(f);
