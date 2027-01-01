import { ConfigError, loadConfig } from "./config.ts";
import { createApp } from "./server.ts";

export const NAME = "together2api";

try {
  const config = loadConfig();
  const server = createApp(config);
  server.listen(config.port, () => {
    // Identity prefixes only. Never key or token values.
    console.log(
      `together2api listening on :${config.port} (${config.production ? "production" : "development"}), ${config.clientTokens.length} client token(s)`,
    );
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
