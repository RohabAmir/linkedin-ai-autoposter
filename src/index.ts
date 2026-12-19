import fs from "node:fs";
import path from "node:path";
import { loadExamplePosts, loadProfile, loadSettings, loadStyleGuide, OUTPUT_DIR } from "./config.js";
import { appendHistory, historyForPrompt, pillarRotation } from "./history.js";
import { researchTopic, writePost } from "./agent.js";
import { renderVisual, type RenderedVisual } from "./visual.js";
import { publishPost } from "./linkedin.js";
import { sendFailureEmail, sendPublishedEmail } from "./email.js";

const log = (step: string, msg: string) => console.log(`[${new Date().toISOString()}] ${step.padEnd(9)} ${msg}`);

function tokenWarning(expiresAt?: string): string | undefined {
  if (!expiresAt) return undefined;
  const days = Math.floor((Date.parse(expiresAt) - Date.now()) / 86_400_000);
  if (Number.isNaN(days) || days > 7) return undefined;
  return `Your LinkedIn access token expires in ${days} day(s) (${expiresAt.slice(0, 10)}). Run "npm run linkedin:auth" and update the LINKEDIN_ACCESS_TOKEN and LINKEDIN_TOKEN_EXPIRES_AT secrets.`;
}

async function main() {
  const settings = loadSettings(process.argv.slice(2));
  const profile = loadProfile();
  const runDir = path.join(OUTPUT_DIR, new Date().toISOString().slice(0, 10));
  fs.mkdirSync(runDir, { recursive: true });
  const today = new Date().toUTCString().slice(0, 16);

  try {
    log("research", `Finding a fresh topic for "${profile.headline}"…`);
    const pillarOrder = pillarRotation(profile.contentPillars);
    const research = await researchTopic({ model: settings.model, profile, pillarOrder, history: historyForPrompt(), today });
    fs.writeFileSync(path.join(runDir, "research.md"), research.brief);
    log("research", `${research.sourceUrls.length} sources consulted`);

    log("write", "Drafting post…");
    const post = await writePost({
      model: settings.model,
      profile,
      styleGuide: loadStyleGuide(),
      examplePosts: loadExamplePosts(),
      research,
      pillars: profile.contentPillars,
    });
    fs.writeFileSync(path.join(runDir, "post.json"), JSON.stringify(post, null, 2));
    fs.writeFileSync(path.join(runDir, "post.txt"), post.post_text);
    log("write", `"${post.topic}" (${post.post_text.length} chars, ${post.format})`);

    log("design", "Rendering visual…");
    let visual: RenderedVisual | null = null;
    try {
      visual = await renderVisual(post, profile, runDir);
      log("design", visual.file);
    } catch (err) {
      log("design", `Visual failed, posting text only: ${(err as Error).message}`);
    }

    let postUrl = "";
    let postUrn: string | undefined;
    if (settings.dryRun) {
      log("publish", "Dry run: skipping LinkedIn");
    } else {
      log("publish", "Publishing to LinkedIn…");
      const published = await publishPost(settings.linkedin, post.post_text, visual, post.visual.title);
      postUrl = published.url;
      postUrn = published.urn;
      log("publish", postUrl);
    }

    appendHistory({
      date: new Date().toISOString(),
      topic: post.topic,
      pillar: post.pillar,
      keywords: post.keywords,
      postUrn,
      postUrl: postUrl || undefined,
      format: visual?.format ?? "image",
      ...(settings.dryRun ? { dryRun: true } : {}),
    });

    if (settings.email) {
      await sendPublishedEmail(settings.email, {
        topic: post.topic,
        text: post.post_text,
        postUrl,
        visualFile: visual?.file,
        dryRun: settings.dryRun,
        tokenWarning: tokenWarning(settings.linkedin.tokenExpiresAt),
        references: post.references,
      });
      log("notify", `Email sent to ${settings.email.to}`);
    } else {
      log("notify", "SMTP not configured: skipping email");
    }
    log("done", "✅");
  } catch (err) {
    console.error(err);
    if (settings.email) {
      const runUrl = process.env.GITHUB_RUN_ID
        ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
        : undefined;
      await sendFailureEmail(settings.email, err, runUrl).catch((e) => console.error("Failure email failed:", e));
    }
    process.exitCode = 1;
  }
}

await main();
