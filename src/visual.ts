import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { chromium, type Browser, type Page } from "playwright-core";
import type { GeneratedPost, } from "./agent.js";
import type { Profile } from "./config.js";

const require = createRequire(import.meta.url);
const MERMAID_JS = require.resolve("mermaid/dist/mermaid.min.js");

const W = 1080;
const H = 1350; // 4:5 portrait — the largest feed footprint on LinkedIn

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const BASE_CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Inter,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:#0b1020}
.page{width:${W}px;height:${H}px;position:relative;overflow:hidden;color:#e8ecf7;
  background:radial-gradient(1200px 700px at 100% 0%,#1e3a8a55,transparent 60%),
             radial-gradient(900px 600px at 0% 100%,#7c3aed40,transparent 60%),#0b1020;
  padding:72px 72px 120px;display:flex;flex-direction:column;page-break-after:always}
.kicker{font-size:22px;letter-spacing:.18em;text-transform:uppercase;color:#7dd3fc;font-weight:700}
h1{font-size:62px;line-height:1.08;font-weight:800;margin-top:18px;color:#fff}
.sub{font-size:28px;line-height:1.35;color:#b8c2dc;margin-top:18px}
.diagram{margin-top:36px;flex:1;min-height:0;background:#ffffff0d;border:1px solid #ffffff1f;border-radius:28px;
  display:flex;align-items:center;justify-content:center;padding:28px}
.diagram svg{max-width:100%;max-height:100%;height:auto}
.points{margin-top:32px;display:grid;gap:18px}
.pt{display:flex;gap:18px;align-items:flex-start;background:#ffffff0a;border:1px solid #ffffff17;border-radius:20px;padding:20px 24px}
.pt .e{font-size:34px;line-height:1}
.pt b{display:block;font-size:27px;color:#fff;margin-bottom:6px}
.pt span{font-size:23px;line-height:1.35;color:#b8c2dc}
.footer{position:absolute;left:72px;right:72px;bottom:44px;display:flex;justify-content:space-between;align-items:center;
  font-size:22px;color:#8ea0c8;border-top:1px solid #ffffff1f;padding-top:22px}
.footer b{color:#fff}
.slide-n{font-size:120px;font-weight:800;color:#ffffff14;position:absolute;right:64px;top:40px}
.slide h2{font-size:56px;line-height:1.12;color:#fff;margin-top:120px;font-weight:800}
.slide ul{margin-top:48px;list-style:none;display:grid;gap:28px}
.slide li{font-size:34px;line-height:1.4;color:#d5dcf0;padding-left:44px;position:relative}
.slide li:before{content:"";position:absolute;left:0;top:16px;width:18px;height:18px;border-radius:6px;background:linear-gradient(135deg,#38bdf8,#a78bfa)}
.cta h2{margin-top:300px}
`;

function footer(profile: Profile, right: string): string {
  return `<div class="footer"><div><b>${esc(profile.name)}</b> · ${esc(profile.headline)}</div><div>${esc(right)}</div></div>`;
}

async function launch(): Promise<Browser> {
  return chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--no-sandbox"],
  });
}

/** Renders Mermaid inside the page; returns false if the code doesn't parse. */
async function renderMermaid(page: Page, code: string): Promise<boolean> {
  if (!code.trim()) return false;
  await page.addScriptTag({ path: MERMAID_JS });
  return page.evaluate(async (src) => {
    const m = (window as any).mermaid;
    m.initialize({
      startOnLoad: false,
      theme: "base",
      securityLevel: "strict",
      htmlLabels: false,
      flowchart: { htmlLabels: false, curve: "basis", padding: 18, nodeSpacing: 40, rankSpacing: 52 },
      themeVariables: {
        fontFamily: "Inter, Segoe UI, Roboto, Arial, sans-serif",
        fontSize: "22px",
        primaryColor: "#1e293b",
        primaryTextColor: "#ffffff",
        nodeTextColor: "#ffffff",
        background: "#0b1020",
        mainBkg: "#1e293b",
        nodeBorder: "#38bdf8",
        primaryBorderColor: "#38bdf8",
        lineColor: "#a78bfa",
        secondaryColor: "#312e81",
        tertiaryColor: "#0f172a",
        clusterBkg: "#111827",
        clusterBorder: "#334155",
        edgeLabelBackground: "#0b1020",
      },
    });
    try {
      const clean = src.replace(/^```(?:mermaid)?\s*|```\s*$/g, "").trim();
      const { svg } = await m.render("diagram-svg", clean);
      const host = document.getElementById("diagram")!;
      host.innerHTML = svg;
      const el = host.querySelector("svg")!;
      // Mermaid keeps its theme in CSS variables on the style attribute: adjust, don't remove it.
      el.style.maxWidth = "100%";
      el.style.maxHeight = "100%";
      el.setAttribute("width", "100%");
      return true;
    } catch {
      return false;
    }
  }, code);
}

export interface RenderedVisual {
  format: "image" | "carousel";
  file: string;
  mime: "image/png" | "application/pdf";
}

export async function renderVisual(post: GeneratedPost, profile: Profile, outDir: string): Promise<RenderedVisual> {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const v = post.visual;

    if (post.format === "carousel" && v.slides.length >= 3) {
      const slides = v.slides
        .map(
          (s, i) => `<section class="page slide"><div class="slide-n">${String(i + 1).padStart(2, "0")}</div>
            <div class="kicker">${esc(post.topic)}</div><h2>${esc(s.heading)}</h2>
            <ul>${s.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>
            ${footer(profile, `${i + 2} / ${v.slides.length + 2}`)}</section>`,
        )
        .join("");
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}
        @page{size:${W}px ${H}px;margin:0}</style></head><body>
        <section class="page"><div class="kicker">${esc(post.pillar.split("(")[0].trim())}</div>
          <h1>${esc(v.title)}</h1><div class="sub">${esc(v.subtitle)}</div>
          <div class="diagram" id="diagram"></div>${footer(profile, "Swipe →")}</section>
        ${slides}
        <section class="page slide cta"><h2>Found this useful?</h2>
          <ul><li>Save it for later</li><li>Share it with your team</li><li>Follow for a new deep-dive every day</li></ul>
          ${footer(profile, `${v.slides.length + 2} / ${v.slides.length + 2}`)}</section>
        </body></html>`;
      await page.setContent(html, { waitUntil: "load" });
      const ok = await renderMermaid(page, v.mermaid);
      if (!ok) {
        // No diagram: show the key points on the cover instead.
        await page.evaluate((pts) => {
          const d = document.getElementById("diagram")!;
          d.className = "points";
          d.innerHTML = pts;
        }, keyPointsHtml(post));
      }
      const file = path.join(outDir, "carousel.pdf");
      await page.pdf({ path: file, width: `${W}px`, height: `${H}px`, printBackground: true });
      return { format: "carousel", file, mime: "application/pdf" };
    }

    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}</style></head><body>
      <section class="page"><div class="kicker">${esc(post.pillar.split("(")[0].trim())}</div>
        <h1>${esc(v.title)}</h1><div class="sub">${esc(v.subtitle)}</div>
        <div class="diagram" id="diagram"></div>
        <div class="points" id="points">${keyPointsHtml(post, 3)}</div>
        ${footer(profile, "♻️ Repost to help others")}</section></body></html>`;
    await page.setContent(html, { waitUntil: "load" });
    const ok = await renderMermaid(page, v.mermaid);
    if (!ok) {
      await page.evaluate((pts) => {
        document.getElementById("diagram")!.remove();
        document.getElementById("points")!.innerHTML = pts;
      }, keyPointsHtml(post, 5));
    }
    const file = path.join(outDir, "infographic.png");
    await page.locator(".page").first().screenshot({ path: file });
    return { format: "image", file, mime: "image/png" };
  } finally {
    await browser.close();
  }
}

function keyPointsHtml(post: GeneratedPost, max = 5): string {
  return post.visual.key_points
    .slice(0, max)
    .map((p) => `<div class="pt"><div class="e">${esc(p.emoji)}</div><div><b>${esc(p.heading)}</b><span>${esc(p.detail)}</span></div></div>`)
    .join("");
}
