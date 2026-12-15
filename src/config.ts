import { mkdirSync, readFileSync, writeFileSync, chmodSync, existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_SERVER = "https://paperplan.ai";

export type Config = { server: string; token?: string; user?: string; org?: string };

function dir(): string {
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "paperplan");
}

export function configPath(): string {
  return join(dir(), "config.json");
}

export function readConfig(): Config {
  const fromEnv = process.env.PAPERPLAN_SERVER;
  try {
    const raw = JSON.parse(readFileSync(configPath(), "utf8")) as Config;
    return { ...raw, server: fromEnv || raw.server || DEFAULT_SERVER, token: process.env.PAPERPLAN_TOKEN || raw.token };
  } catch {
    return { server: fromEnv || DEFAULT_SERVER, token: process.env.PAPERPLAN_TOKEN };
  }
}

export function writeConfig(config: Config): void {
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  writeFileSync(configPath(), JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  chmodSync(configPath(), 0o600);
}

export function clearConfig(): void {
  if (existsSync(configPath())) rmSync(configPath());
}
