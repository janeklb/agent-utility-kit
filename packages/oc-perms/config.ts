import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";

export function defaultConfigPath() {
  return join(
    process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
    "opencode",
    "opencode.jsonc",
  );
}
