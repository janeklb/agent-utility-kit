import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";

export type ConfigPreview = Readonly<{ path: string; candidate: string }>;
type ConfigReview = boolean | { backup: boolean };

async function statIfExists(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function globalConfigPath(configHome: string) {
  const directory = join(configHome, "opencode");
  const jsonc = join(directory, "opencode.jsonc");
  const json = join(directory, "opencode.json");
  return !await statIfExists(jsonc) && await statIfExists(json) ? json : jsonc;
}

// Capture the original once; update owns staging, review, verification and cleanup.
// initialSource permits creating a missing config, but never repairs an existing one.
export async function openConfig(path: string, initialSource?: string) {
  path = resolve(path);
  const stat = await statIfExists(path);
  if (stat && (!stat.isFile() || stat.nlink !== 1)) {
    throw new Error(
      "Config must be a regular file, not a symlink or hard link.",
    );
  }
  const original = stat ? await readFile(path) : null;
  if (!original && initialSource === undefined) {
    throw new Error(`Config does not exist: ${path}`);
  }
  const source = original ? original.toString("utf8") : initialSource!;
  if (original && !Buffer.from(source).equals(original)) {
    throw new Error("Config is not valid UTF-8.");
  }

  const checkOriginal = async () => {
    const now = await statIfExists(path);
    if (
      stat
        ? !now?.isFile() || now.nlink !== 1 || now.ino !== stat.ino ||
          now.dev !== stat.dev || now.mode !== stat.mode ||
          now.mtimeMs !== stat.mtimeMs ||
          !(await readFile(path)).equals(original!)
        : now !== null
    ) throw new Error("Config changed; rerun the command.");
  };

  return {
    path,
    source,
    async update(
      text: string,
      review: (files: ConfigPreview) => ConfigReview | Promise<ConfigReview> =
        () => true,
    ): Promise<{ applied: boolean; backup?: string }> {
      if (text === source) return { applied: false };
      await checkOriginal();
      await mkdir(dirname(path), { recursive: true });
      const directory = await mkdtemp(join(dirname(path), ".opencode-config-"));
      const candidate = join(directory, "opencode.jsonc");
      try {
        await writeFile(candidate, text, { mode: 0o600, flag: "wx" });
        const staged = await lstat(candidate);
        if (await readFile(candidate, "utf8") !== text) {
          throw new Error("Candidate verification failed.");
        }
        const decision = await review({ path, candidate });
        if (!decision) return { applied: false };
        await checkOriginal();
        const now = await lstat(candidate);
        if (
          !now.isFile() || now.nlink !== 1 || now.ino !== staged.ino ||
          now.dev !== staged.dev || await readFile(candidate, "utf8") !== text
        ) {
          throw new Error(
            "Candidate changed since validation; refusing to apply.",
          );
        }
        let backup: string | undefined;
        if (original && (decision === true || decision.backup)) {
          backup = `${path}.backup-${
            new Date().toISOString().replace(/[:.]/g, "-")
          }-${randomUUID()}`;
          await writeFile(backup, original, { mode: 0o600, flag: "wx" });
          if (!(await readFile(backup)).equals(original)) {
            throw new Error("Backup verification failed.");
          }
        }
        await chmod(candidate, stat ? stat.mode & 0o777 : 0o600);
        await checkOriginal();
        await rename(candidate, path);
        return { applied: true, backup };
      } finally {
        await rm(directory, { recursive: true });
      }
    },
  };
}
