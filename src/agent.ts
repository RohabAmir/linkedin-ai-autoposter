import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { Profile } from "./config.js";

const client = new Anthropic();

/** Server-side fallback: if the primary model declines, the API retries on a suitable model in the same call. */
const FALLBACK = {
  betas: ["server-side-fallback-2026-07-01"] as Anthropic.Beta.AnthropicBeta[],
  fallbacks: "default" as const,
};

export interface ResearchResult {
  brief: string;
  sourceUrls: string[];
}

function textOf(content: Anthropic.Beta.BetaContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}

function collectUrls(content: Anthropic.Beta.BetaContentBlock[], into: Set<string>): void {
  for (const block of content) {
    if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
      for (const r of block.content) if (r.type === "web_search_result") into.add(r.url);
    }
    if (block.type === "web_fetch_tool_result" && block.content.type === "web_fetch_result") {
      into.add(block.content.url);
    }
    if (block.type === "text" && block.citations) {
      for (const c of block.citations) if ("url" in c && typeof c.url === "string") into.add(c.url);
    }
  }
}

/**
 * Step 1 — Research agent.
 * Claude searches the live web, picks one fresh topic that fits the profile and was never posted before,
 * then reads official docs/blogs to collect verified facts and links.
 */
export async function researchTopic(opts: {
  model: string;
  profile: Profile;
  pillarOrder: string[];
  history: string;
  today: string;
}): Promise<ResearchResult> {
  const { profile } = opts;
  const system = `You are the research half of an autonomous LinkedIn content team for ${profile.name}, a "${profile.headline}".
Your job: find ONE timely, genuinely useful technical topic for today's post, then research it deeply from official sources.

Profile "About": ${profile.about}
Audience: ${profile.audience.join("; ")}
Preferred sources: ${profile.preferredSources.join(", ")}
Never cover: ${profile.avoidTopics.join(", ")}`;

  const user = `Today is ${opts.today}.

Content pillars, least-recently-used first (prefer the first ones unless something far bigger happened elsewhere):
${opts.pillarOrder.map((p, i) => `${i + 1}. ${p}`).join("\n")}

Topics already posted (do NOT repeat these or a near-duplicate angle):
${opts.history}

Steps:
1. Use web search to scan what's new in the last ~2 weeks across the pillars: releases, spec changes, new features, important announcements from AI labs, frameworks and cloud platforms.
2. Pick ONE topic that (a) is new to this account, (b) teaches something concrete (what it is, how it works, architecture/lifecycle, what changed, how to use it), (c) would make a recruiter see deep, current expertise. Evergreen explainers tied to a recent change are great (e.g. "What is MCP: architecture, lifecycle and what changed in the latest spec").
3. Fetch and read the official documentation / official blog / spec / changelog for it. Verify every fact you will report.
4. Reply with a research brief in this format:

TOPIC: <one line>
PILLAR: <the pillar it belongs to, copied exactly from the list>
WHY NOW: <what changed recently, with date>
KEY FACTS:
- <fact> [source URL]
  (8–15 facts, each with the exact URL it came from)
HOW IT WORKS: <architecture, lifecycle, or step-by-step flow, ordered, suitable for a flowchart>
PRACTICAL TAKEAWAYS: <3–5 bullets>
OFFICIAL LINKS:
- <title> — <url>
  (2–5 official URLs you actually opened)`;

  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: user }];
  const urls = new Set<string>();

  for (let turn = 0; turn < 6; turn++) {
    const stream = client.beta.messages.stream({
      model: opts.model,
      max_tokens: 64000,
      ...FALLBACK,
      thinking: { type: "adaptive" },
      output_config: { effort: "high" },
      system,
      tools: [
        { type: "web_search_20260318", name: "web_search", max_uses: 12 },
        { type: "web_fetch_20260318", name: "web_fetch", max_uses: 8 },
      ],
      messages,
    });
    const message = await stream.finalMessage();
    collectUrls(message.content, urls);

    if (message.stop_reason === "refusal") throw new Error("Research request was declined by the model.");
    if (message.stop_reason === "pause_turn") {
      // Long server-tool turn: send it back so the server continues where it stopped.
      messages.push({ role: "assistant", content: message.content });
      continue;
    }
    const brief = textOf(message.content).trim();
    if (!brief) throw new Error(`Research returned no text (stop_reason=${message.stop_reason}).`);
    return { brief, sourceUrls: [...urls] };
  }
  throw new Error("Research did not finish within the turn limit.");
}

export const PostSchema = z.object({
  topic: z.string().describe("Short topic title, e.g. 'MCP architecture & lifecycle (2026 spec)'"),
  pillar: z.string().describe("Content pillar, copied from the research brief"),
  keywords: z.array(z.string()).describe("4-8 lowercase keywords for de-duplication"),
  post_text: z
    .string()
    .describe(
      "The complete LinkedIn post exactly as it will be published: hook, body, '📚 Sources:' with official URLs, a question CTA, hashtags on the last line. Plain text, no markdown.",
    ),
  references: z
    .array(z.object({ title: z.string(), url: z.string() }))
    .describe("Official links cited in the post (2-5)"),
  format: z
    .enum(["image", "carousel"])
    .describe("'image' = one infographic with a flowchart (architectures, flows); 'carousel' = multi-page PDF (step-by-step guides, comparisons, lists)"),
  visual: z.object({
    title: z.string().describe("Big title on the visual, max ~60 chars"),
    subtitle: z.string().describe("One-line subtitle, max ~90 chars"),
    mermaid: z
      .string()
      .describe(
        "Mermaid 'flowchart TD' or 'flowchart LR' code (no ``` fences) showing the architecture / lifecycle / flow. 5-10 nodes, short labels (max 4 words), node ids alphanumeric, labels in double quotes. Empty string if no flow fits.",
      ),
    key_points: z
      .array(z.object({ emoji: z.string(), heading: z.string(), detail: z.string() }))
      .describe("3-5 key points shown on the infographic; detail max ~110 chars"),
    slides: z
      .array(z.object({ heading: z.string(), bullets: z.array(z.string()) }))
      .describe("For carousel: 5-8 slides after the cover, 2-4 short bullets each. For image: empty array."),
  }),
});

export type GeneratedPost = z.infer<typeof PostSchema>;

/**
 * Step 2 — Writer agent.
 * Turns the research brief into a post in the account's voice + a spec for the visual, as validated JSON.
 */
export async function writePost(opts: {
  model: string;
  profile: Profile;
  styleGuide: string;
  examplePosts: string;
  research: ResearchResult;
  pillars: string[];
}): Promise<GeneratedPost> {
  const system = `You are the writer half of an autonomous LinkedIn content team for ${opts.profile.name} (${opts.profile.headline}).
Write in their voice for: ${opts.profile.audience.join("; ")}.

STYLE GUIDE:
${opts.styleGuide}

${opts.examplePosts ? `PAST POSTS TO IMITATE (voice, length, formatting):\n${opts.examplePosts}` : ""}`;

  const allowed = opts.research.sourceUrls.slice(0, 80).join("\n");
  let feedback = "";

  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await client.beta.messages.parse({
      model: opts.model,
      max_tokens: 16000,
      ...FALLBACK,
      thinking: { type: "adaptive" },
      output_config: { effort: "high", format: betaZodOutputFormat(PostSchema) },
      system,
      messages: [
        {
          role: "user",
          content: `Write today's LinkedIn post from this research brief. Use only facts in the brief.

RESEARCH BRIEF:
${opts.research.brief}

URLs that were actually opened during research (only cite official links from this list):
${allowed}

Valid pillars: ${opts.pillars.join(" | ")}
${feedback}`,
        },
      ],
    });

    if (response.stop_reason === "refusal") throw new Error("Writing request was declined by the model.");
    const post = response.parsed_output;
    if (!post) throw new Error(`Writer returned no structured output (stop_reason=${response.stop_reason}).`);

    const problems: string[] = [];
    if (post.post_text.length > 2900) problems.push(`post_text is ${post.post_text.length} characters; it must be under 2,900.`);
    if (post.post_text.length < 600) problems.push("post_text is too short; aim for 1,200-2,200 characters.");
    if (/\*\*|^#{1,6} /m.test(post.post_text)) problems.push("post_text contains markdown (** or #); LinkedIn shows it literally.");
    if (post.references.length === 0) problems.push("Include 2-5 official references.");

    if (problems.length === 0) return post;
    feedback = `\nYOUR PREVIOUS ATTEMPT HAD PROBLEMS — fix them:\n- ${problems.join("\n- ")}`;
  }
  throw new Error("Writer could not produce a valid post after 3 attempts.");
}
