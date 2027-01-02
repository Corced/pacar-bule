// Env is read here and nowhere else. Boot fails loudly on a bad shape.
export type LogLevel = "debug" | "info" | "warn" | "error";

export type Config = {
  clientTokens: string[];
  tokenStorePath: string | undefined;
  rateLimitRpm: number;
  rateLimitTpm: number;
  port: number;
  production: boolean;
  logLevel: LogLevel;
  /** Donor profiles; each opens its own browser on chatCdpPort + index. */
  chatProfileDirs: string[];
  chatBrowserPath: string;
  chatCdpPort: number;
  chatOrigin: string;
  chatBootWaitMs: number;
};

const LOG_LEVELS: LogLevel[] = ["debug", "info", "warn", "error"];
const MIN_TOKEN_LEN = 24;

export class ConfigError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`invalid configuration:\n  - ${problems.join("\n  - ")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

const int = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return Number.isInteger(n) ? n : NaN;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];
  const production = env.NODE_ENV === "production";

  const clientTokens = (env.CLIENT_TOKENS ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  for (const t of clientTokens) {
    if (t.length < MIN_TOKEN_LEN) problems.push(`CLIENT_TOKENS has a token shorter than ${MIN_TOKEN_LEN} chars`);
  }
  if (production && clientTokens.length === 0) {
    problems.push("CLIENT_TOKENS is empty; refusing to run an open relay in production");
  }

  const port = int(env.PORT, 8080);
  if (Number.isNaN(port) || port < 0 || port > 65535) problems.push("PORT must be an integer 0-65535");

  const rateLimitRpm = int(env.RATE_LIMIT_RPM, 60);
  if (Number.isNaN(rateLimitRpm) || rateLimitRpm < 1) problems.push("RATE_LIMIT_RPM must be a positive integer");

  const rateLimitTpm = int(env.RATE_LIMIT_TPM, 60000);
  if (Number.isNaN(rateLimitTpm) || rateLimitTpm < 1) problems.push("RATE_LIMIT_TPM must be a positive integer");

  const logLevel = (env.LOG_LEVEL ?? "info") as LogLevel;
  if (!LOG_LEVELS.includes(logLevel)) problems.push(`LOG_LEVEL must be one of ${LOG_LEVELS.join(", ")}`);

  const chatOrigin = (env.CHAT_ORIGIN ?? "").trim() || "https://chat.together.ai";
  const chatCdpPort = int(env.CHAT_CDP_PORT, 9222);
  if (Number.isNaN(chatCdpPort) || chatCdpPort < 1 || chatCdpPort > 65535) problems.push("CHAT_CDP_PORT must be an integer 1-65535");
  const chatBootWaitMs = int(env.CHAT_BOOT_WAIT_MS, 8000);
  if (Number.isNaN(chatBootWaitMs) || chatBootWaitMs < 0) problems.push("CHAT_BOOT_WAIT_MS must be a non-negative integer");
  // Comma-separated: one signed-in Chrome profile per donor.
  const chatProfileDirs = (env.CHAT_PROFILE_DIR ?? "")
    .split(",")
    .map((d) => d.trim())
    .filter(Boolean);
  if (chatProfileDirs.length === 0) problems.push("CHAT_PROFILE_DIR is required (one or more signed-in Chrome profiles, comma-separated)");
  if (chatCdpPort + chatProfileDirs.length - 1 > 65535) problems.push("CHAT_CDP_PORT leaves no room for one port per profile");

  if (problems.length) throw new ConfigError(problems);

  return {
    clientTokens,
    tokenStorePath: env.TOKEN_STORE_PATH?.trim() || undefined,
    rateLimitRpm,
    rateLimitTpm,
    port,
    production,
    logLevel,
    chatProfileDirs,
    // ponytail: one browser binary path for every donor on this host.
    chatBrowserPath: (env.CHAT_BROWSER_PATH ?? "").trim() || "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    chatCdpPort,
    chatOrigin,
    chatBootWaitMs,
  };
}
