// Env is read here and nowhere else. Boot fails loudly on a bad shape.
export type LogLevel = "debug" | "info" | "warn" | "error";

export type Config = {
  togetherApiKey: string;
  togetherBaseUrl: string;
  clientTokens: string[];
  tokenStorePath: string | undefined;
  rateLimitRpm: number;
  rateLimitTpm: number;
  port: number;
  production: boolean;
  logLevel: LogLevel;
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

  const togetherApiKey = (env.TOGETHER_API_KEY ?? "").trim();
  if (!togetherApiKey) problems.push("TOGETHER_API_KEY is required");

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

  if (problems.length) throw new ConfigError(problems);

  return {
    // ponytail: upstream base is a copied env value, not a per-caller setting.
    togetherApiKey,
    togetherBaseUrl: (env.TOGETHER_BASE_URL ?? "").trim() || "https://api.together.xyz/v1",
    clientTokens,
    tokenStorePath: env.TOKEN_STORE_PATH?.trim() || undefined,
    rateLimitRpm,
    rateLimitTpm,
    port,
    production,
    logLevel,
  };
}
