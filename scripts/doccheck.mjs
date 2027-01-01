// Doc check. Fails when STATUS.md and README.md disagree about what ships,
// or when a proof word is misspelled or a status lacks justification.
import { readFileSync } from "node:fs";

const WORDS = ["stub-proven", "live-confirmed", "unproven", "refuted"];
const files = { status: "STATUS.md", readme: "README.md", env: ".env.example", agents: "AGENTS.md" };

const text = Object.fromEntries(
  Object.entries(files).map(([k, f]) => {
    try {
      return [k, readFileSync(f, "utf8")];
    } catch {
      console.error(`doccheck: missing ${f}`);
      process.exit(1);
    }
  }),
);

const errors = [];
const rows = text.status
  .split("\n")
  .filter((l) => l.startsWith("| ") && l.includes("|") && !l.includes("---"))
  .map((l) => l.split("|").map((c) => c.trim()))
  .filter((c) => c.length > 3 && c[1] !== "Route" && c[1] !== "Piece")
  .map((c) => ({ name: c[1], status: c[2], evidence: c[3] }));

if (rows.length === 0) errors.push("STATUS.md has no table rows");

for (const row of rows) {
  if (!WORDS.includes(row.status)) {
    errors.push(`STATUS.md "${row.name}": status "${row.status}" is not one of the four proof words`);
  }
  if ((row.status === "stub-proven" || row.status === "live-confirmed") && row.evidence === "—") {
    errors.push(`STATUS.md "${row.name}": "${row.status}" with no evidence`);
  }
  // Every README endpoint must be accounted for in STATUS.md.
  if (row.name.startsWith("/")) {
    const path = row.name.split(" ")[0].replace(/^GET |^POST /, "");
    if (row.status === "unproven" && text.readme.includes(`\`${path}\``)) {
      errors.push(`"${path}" is shipped in README.md but unproven in STATUS.md`);
    }
  }
}

// A proof word for something not in STATUS.md means the table lost a row.
const stray = text.readme.match(/\b(stub-proven|live-confirmed|refuted)\b/g) ?? [];
if (stray.length) errors.push(`proof words belong in STATUS.md, not README.md: ${stray.join(", ")}`);

// Secret hygiene: .env.example carries names, never values.
for (const line of text.env.split("\n")) {
  if (/^(TOGETHER_API_KEY|CLIENT_TOKENS)=.+/.test(line)) {
    errors.push(`.env.example assigns a value to ${line.split("=")[0]} — names only`);
  }
}

const SECRET_SHAPES = [/\b[a-f0-9]{64}\b/i, /\btgp_v1_[A-Za-z0-9]{16,}/];
for (const [k, body] of Object.entries(text)) {
  if (SECRET_SHAPES.some((re) => re.test(body))) errors.push(`${files[k]} contains something shaped like a secret`);
}

if (text.agents.length > 6000) errors.push(`AGENTS.md is ${text.agents.length} chars, keep it under ~100 lines`);

if (errors.length) {
  for (const e of errors) console.error(`doccheck: ${e}`);
  console.error(`doccheck: ${errors.length} problem(s), ${rows.length} row(s) checked`);
  process.exit(1);
}
console.log(`doccheck: ok, ${rows.length} row(s) checked`);
