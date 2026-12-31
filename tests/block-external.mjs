// Preload for tests: any request that leaves this computer fails.
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return real(input, init);
  process.stderr.write(`BLOCKED outside request to ${url.hostname}\n`);
  throw new Error(`Test blocked an outside request to ${url.hostname}`);
};
