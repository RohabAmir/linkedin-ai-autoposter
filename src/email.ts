import fs from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import type { Settings } from "./config.js";

type EmailCfg = NonNullable<Settings["email"]>;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function send(cfg: EmailCfg, subject: string, html: string, attachments: { path: string }[] = []) {
  const transport = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: { user: cfg.user, pass: cfg.pass },
  });
  await transport.sendMail({
    from: cfg.from,
    to: cfg.to,
    subject,
    html,
    attachments: attachments.map((a) => ({ filename: path.basename(a.path), path: a.path })),
  });
}

const wrap = (body: string) => `<div style="font-family:Segoe UI,Roboto,Arial,sans-serif;max-width:680px;margin:auto;color:#111">${body}
<p style="color:#888;font-size:12px;margin-top:32px">Sent by linkedin-ai-autoposter · GitHub Actions</p></div>`;

export async function sendPublishedEmail(
  cfg: EmailCfg,
  p: { topic: string; text: string; postUrl: string; visualFile?: string; dryRun: boolean; tokenWarning?: string; references: { title: string; url: string }[] },
) {
  const button = p.dryRun
    ? `<p><b>Dry run:</b> nothing was posted. This is a preview.</p>`
    : `<p><a href="${p.postUrl}" style="background:#0a66c2;color:#fff;padding:12px 20px;border-radius:24px;text-decoration:none;font-weight:600">Open the post on LinkedIn</a></p>
       <p style="font-size:14px;color:#444">To edit or delete: open the post → <b>…</b> menu (top right) → <b>Edit post</b> or <b>Delete post</b>.</p>`;
  const refs = p.references.map((r) => `<li><a href="${r.url}">${esc(r.title)}</a></li>`).join("");
  await send(
    cfg,
    `${p.dryRun ? "[Preview] " : "✅ Posted on LinkedIn: "}${p.topic}`,
    wrap(`<h2 style="margin-bottom:4px">${esc(p.topic)}</h2>
      ${p.tokenWarning ? `<p style="background:#fff4e5;padding:12px;border-radius:8px">⚠️ ${esc(p.tokenWarning)}</p>` : ""}
      ${button}
      <h3>Post text</h3>
      <pre style="white-space:pre-wrap;font-family:inherit;background:#f5f7fa;padding:16px;border-radius:8px">${esc(p.text)}</pre>
      <h3>Sources</h3><ul>${refs}</ul>
      <p>The generated visual is attached.</p>`),
    p.visualFile && fs.existsSync(p.visualFile) ? [{ path: p.visualFile }] : [],
  );
}

export async function sendFailureEmail(cfg: EmailCfg, error: unknown, runUrl?: string) {
  const msg = error instanceof Error ? `${error.message}\n\n${error.stack ?? ""}` : String(error);
  const tokenHint = /HTTP 401|expired|invalid_token/i.test(msg)
    ? "<p><b>Your LinkedIn access token looks expired.</b> Run <code>npm run linkedin:auth</code> locally and update the <code>LINKEDIN_ACCESS_TOKEN</code> secret.</p>"
    : "";
  await send(
    cfg,
    "❌ LinkedIn auto-post failed today",
    wrap(`<h2>Today's post was not published</h2>${tokenHint}
      ${runUrl ? `<p><a href="${runUrl}">Open the workflow run</a></p>` : ""}
      <pre style="white-space:pre-wrap;background:#fdf2f2;padding:16px;border-radius:8px">${esc(msg)}</pre>`),
  );
}
