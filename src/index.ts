import { ConfigError, loadConfig } from "./config.ts";
import { createBridge } from "./bridge.ts";
import { createApp } from "./server.ts";

export const NAME = "together2api";

try {
  const config = loadConfig();
  const bridge = await createBridge(config);
  const server = createApp(config, undefined, bridge);
  server.listen(config.port, () => {
    // Identity prefixes only. Never key or token values.
    console.log(
      `together2api listening on :${config.port} (${config.production ? "production" : "development"}), ${config.clientTokens.length} client token(s), ${config.chatProfileDirs.length} chat donor(s)`,
    );
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      void bridge.close();
      server.close(() => process.exit(0));
    });
  }
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
