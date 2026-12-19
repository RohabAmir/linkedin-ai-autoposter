import fs from "node:fs";
import path from "node:path";

export const ROOT = process.cwd();
export const OUTPUT_DIR = path.join(ROOT, "output");

export interface Profile {
  name: string;
  profileUrl: string;
  headline: string;
  about: string;
  audience: string[];
  contentPillars: string[];
  avoidTopics: string[];
  preferredSources: string[];
}

function readText(rel: string): string {
  const file = path.join(ROOT, rel);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

export function loadProfile(): Profile {
  return JSON.parse(readText("config/profile.json")) as Profile;
}

export function loadStyleGuide(): string {
  return readText("config/style-guide.md");
}

/** Example posts, without the instructions header and HTML comments. */
export function loadExamplePosts(): string {
  const raw = readText("config/example-posts.md").replace(/<!--[\s\S]*?-->/g, "");
  const parts = raw.split(/^---$/m).slice(1).map((p) => p.trim()).filter(Boolean);
  return parts.join("\n\n---\n\n");
}

function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v && v.trim() !== "") return v.trim();
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required environment variable ${name}`);
}

export interface Settings {
  dryRun: boolean;
  model: string;
  linkedin: {
    accessToken: string;
    authorUrn: string;
    apiVersion: string;
    tokenExpiresAt?: string;
    visibility: "PUBLIC" | "CONNECTIONS";
  };
  email: {
    host: string;
    port: number;
    user: string;
    pass: string;
    from: string;
    to: string;
  } | null;
}

/** LinkedIn's versioned API keeps each monthly version alive ~12 months; two months back is always live. */
function defaultLinkedInVersion(): string {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 2);
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function loadSettings(argv: string[]): Settings {
  const dryRun = argv.includes("--dry-run") || process.env.DRY_RUN === "true";

  const emailConfigured = !!process.env.SMTP_HOST && !!process.env.EMAIL_TO;
  return {
    dryRun,
    model: env("CLAUDE_MODEL", "claude-opus-5-5"),
    linkedin: {
      accessToken: dryRun ? env("LINKEDIN_ACCESS_TOKEN", "") : env("LINKEDIN_ACCESS_TOKEN"),
      authorUrn: dryRun ? env("LINKEDIN_AUTHOR_URN", "") : env("LINKEDIN_AUTHOR_URN"),
      apiVersion: env("LINKEDIN_API_VERSION", defaultLinkedInVersion()),
      tokenExpiresAt: process.env.LINKEDIN_TOKEN_EXPIRES_AT || undefined,
      visibility: env("LINKEDIN_VISIBILITY", "PUBLIC") === "CONNECTIONS" ? "CONNECTIONS" : "PUBLIC",
    },
    email: emailConfigured
      ? {
          host: env("SMTP_HOST"),
          port: Number(env("SMTP_PORT", "465")),
          user: env("SMTP_USER"),
          pass: env("SMTP_PASS"),
          from: env("EMAIL_FROM", env("SMTP_USER")),
          to: env("EMAIL_TO"),
        }
      : null,
  };
}
