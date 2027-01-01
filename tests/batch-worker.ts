/** Started by batch.test.ts and killed in the middle of its work. */
import { nudge } from "../lib/edit/batch.ts";
import { reconcileEdits } from "../lib/edit/jobs.ts";
await reconcileEdits(); await nudge();
setInterval(() => {}, 1000);
