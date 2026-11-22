/**
 * Copies the flag-icons SVGs the game actually uses into `public/flags/`.
 *
 * The list comes from `src/data/territories.json`, so this needs no raw map
 * data and runs before every `pnpm dev` and `pnpm build`. `public/flags/` is
 * gitignored: the flags ship from the `flag-icons` package, not the repo.
 *
 * Run with: node --experimental-strip-types scripts/copy-flags.ts
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const META = join(ROOT, "src/data/territories.json");
const SOURCE = join(ROOT, "node_modules/flag-icons/flags/4x3");
const TARGET = join(ROOT, "public/flags");

interface FlagEntry {
  id: string;
  flag: string | null;
}

function readFlagEntries(): FlagEntry[] {
  const parsed: unknown = JSON.parse(readFileSync(META, "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("territories" in parsed) || !Array.isArray(parsed.territories)) {
    throw new Error(`${META} has no territories array`);
  }
  return parsed.territories.map((entry: unknown): FlagEntry => {
    if (typeof entry !== "object" || entry === null || !("id" in entry) || !("flag" in entry)) throw new Error("Malformed territory entry");
    const { id, flag } = entry;
    if (typeof id !== "string" || (flag !== null && typeof flag !== "string")) throw new Error(`Malformed id/flag on ${String(id)}`);
    return { id, flag };
  });
}

function main(): void {
  if (!existsSync(SOURCE)) throw new Error(`Missing ${SOURCE}. Run \`pnpm install\` first.`);
  const codes = new Map<string, string>();
  for (const { id, flag } of readFlagEntries()) if (flag) codes.set(flag, id);

  rmSync(TARGET, { recursive: true, force: true });
  mkdirSync(TARGET, { recursive: true });
  for (const [code, id] of codes) {
    const source = join(SOURCE, `${code}.svg`);
    if (!existsSync(source)) throw new Error(`flag-icons has no ${code}.svg (needed by ${id})`);
    copyFileSync(source, join(TARGET, `${code}.svg`));
  }
  console.log(`flags: copied ${readdirSync(TARGET).length} SVGs to public/flags`);
}

main();
