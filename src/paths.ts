import path from "node:path";
import { fileURLToPath } from "node:url";

// src/paths.ts 与 dist/paths.js 都位于项目根目录下一级
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const WEB_DIR = path.join(ROOT, "web");
export const AGENT_DIR = path.join(ROOT, "agent");
export const SCHEMA_DIR = path.join(ROOT, "schemas");
export const MIGRATIONS_DIR = path.join(ROOT, "src", "db", "migrations");
