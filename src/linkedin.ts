import fs from "node:fs";
import type { Settings } from "./config.js";
import type { RenderedVisual } from "./visual.js";

const API = "https://api.linkedin.com/rest";

type LI = Settings["linkedin"];

export class LinkedInError extends Error {
  constructor(message: string, readonly status: number, readonly body: string) {
    super(`${message} (HTTP ${status}): ${body.slice(0, 500)}`);
  }
}

function headers(li: LI, extra: Record<string, string> = {}): Record<string, string> {
  return {
    Authorization: `Bearer ${li.accessToken}`,
    "LinkedIn-Version": li.apiVersion,
    "X-Restli-Protocol-Version": "2.0.0",
    ...extra,
  };
}

async function call(li: LI, url: string, init: RequestInit, what: string): Promise<Response> {
  const res = await fetch(url, { ...init, headers: { ...headers(li), ...(init.headers as Record<string, string>) } });
  if (!res.ok) throw new LinkedInError(what, res.status, await res.text());
  return res;
}

/**
 * LinkedIn's "little text" format treats these characters as markup; unescaped they silently cut the post.
 * Hashtags are turned into real hashtag entities.
 */
export function toLittleText(text: string): string {
  const escape = (s: string) => s.replace(/[\\|{}@\[\]()<>*_~#]/g, (c) => `\\${c}`);
  const out: string[] = [];
  let last = 0;
  for (const m of text.matchAll(/(?<=^|\s)#([\p{L}\p{N}_]+)/gu)) {
    out.push(escape(text.slice(last, m.index)));
    out.push(`{hashtag|\\#|${m[1]}}`);
    last = m.index! + m[0].length;
  }
  out.push(escape(text.slice(last)));
  return out.join("");
}

async function uploadAsset(li: LI, visual: RenderedVisual): Promise<string> {
  const kind = visual.format === "image" ? "images" : "documents";
  const init = await call(
    li,
    `${API}/${kind}?action=initializeUpload`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initializeUploadRequest: { owner: li.authorUrn } }),
    },
    `Initialize ${kind} upload`,
  );
  const { value } = (await init.json()) as { value: { uploadUrl: string; image?: string; document?: string } };
  const urn = value.image ?? value.document;
  if (!urn) throw new Error("LinkedIn did not return an asset URN");

  const bytes = fs.readFileSync(visual.file);
  const put = await fetch(value.uploadUrl, {
    method: "PUT",
    headers: { Authorization: `Bearer ${li.accessToken}`, "Content-Type": visual.mime },
    body: bytes,
  });
  if (!put.ok) throw new LinkedInError(`Upload ${kind}`, put.status, await put.text());

  // Wait until LinkedIn has processed the asset, otherwise post creation can fail.
  for (let i = 0; i < 30; i++) {
    const res = await fetch(`${API}/${kind}/${encodeURIComponent(urn)}`, { headers: headers(li) });
    if (res.ok) {
      const status = ((await res.json()) as { status?: string }).status;
      if (status === "AVAILABLE") return urn;
      if (status === "PROCESSING_FAILED") throw new Error(`LinkedIn failed to process ${urn}`);
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return urn; // still processing: try posting anyway
}

export interface PublishedPost {
  urn: string;
  url: string;
}

export async function publishPost(li: LI, text: string, visual: RenderedVisual | null, title: string): Promise<PublishedPost> {
  const content = visual ? { media: { id: await uploadAsset(li, visual), title } } : undefined;

  const res = await call(
    li,
    `${API}/posts`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        author: li.authorUrn,
        commentary: toLittleText(text),
        visibility: li.visibility,
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        ...(content ? { content } : {}),
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
      }),
    },
    "Create post",
  );
  const urn = res.headers.get("x-restli-id") ?? res.headers.get("x-linkedin-id") ?? "";
  return { urn, url: urn ? `https://www.linkedin.com/feed/update/${urn}/` : "https://www.linkedin.com/in/me/recent-activity/all/" };
}
