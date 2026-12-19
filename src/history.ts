import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./config.js";

export interface HistoryEntry {
  date: string; // ISO timestamp
  topic: string;
  pillar: string;
  keywords: string[];
  postUrn?: string;
  postUrl?: string;
  format: "image" | "carousel";
  dryRun?: boolean;
}

const FILE = path.join(ROOT, "data/history.json");

export function loadHistory(): HistoryEntry[] {
  if (!fs.existsSync(FILE)) return [];
  return (JSON.parse(fs.readFileSync(FILE, "utf8")) as { posts: HistoryEntry[] }).posts;
}

export function appendHistory(entry: HistoryEntry): void {
  const posts = loadHistory();
  posts.push(entry);
  fs.writeFileSync(FILE, JSON.stringify({ posts }, null, 2) + "\n");
}

/** Compact list the agent sees so it never repeats a topic. */
export function historyForPrompt(limit = 120): string {
  const posts = loadHistory().slice(-limit);
  if (posts.length === 0) return "(no posts yet)";
  return posts
    .map((p) => `- ${p.date.slice(0, 10)} [${p.pillar}] ${p.topic} (keywords: ${p.keywords.join(", ")})`)
    .join("\n");
}

/** Pillars used least recently come first, to rotate content. */
export function pillarRotation(pillars: string[]): string[] {
  const posts = loadHistory();
  const lastUsed = (pillar: string) => {
    for (let i = posts.length - 1; i >= 0; i--) if (posts[i].pillar === pillar) return i;
    return -1;
  };
  return [...pillars].sort((a, b) => lastUsed(a) - lastUsed(b));
}
