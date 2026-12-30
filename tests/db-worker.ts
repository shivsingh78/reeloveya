// Child process for the crash test: queue a render and keep running until killed.
import { enqueueRender } from "../lib/render/queue";
await enqueueRender(process.argv[2]);
setInterval(() => {}, 1000);
