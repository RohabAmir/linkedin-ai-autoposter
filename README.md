# LinkedIn AI Autoposter

**An autonomous AI content agent that researches, writes, designs and publishes a LinkedIn post every day, then emails you a link to review it.**

I used to open Claude every day, give it a topic, ask for a detailed professional post with a flowchart or PDF, and paste the result into LinkedIn by hand. This project automates the whole thing. At **12:01 PM every day** it:

1. **Finds a fresh topic.** A Claude research agent searches the live web for what changed in AI and full stack engineering in the last two weeks, matches it to the profile's headline and content pillars, and skips anything already posted.
2. **Researches from official sources.** It reads the official docs, engineering blogs, specs and changelogs, and keeps the URLs it actually opened.
3. **Writes the post** in the account's voice (`config/style-guide.md` plus your past posts), with a hook, skimmable points, official source links, a question for comments and hashtags. The output is schema-validated JSON and goes through automatic quality checks (length, no markdown, references present).
4. **Designs a visual.** Either a 1080×1350 infographic with a rendered **Mermaid flowchart**, or a multi-page **PDF carousel** for step-by-step topics.
5. **Publishes to LinkedIn** through the official Posts, Images and Documents APIs.
6. **Emails you** the post link, text, sources and visual, so you can edit or delete it. If a run fails, you get an email with the error instead.

```mermaid
flowchart LR
  A["⏰ Cron 12:01 PM<br/>GitHub Actions"] --> B["🔎 Research agent<br/>Claude + web search/fetch"]
  H[("data/history.json<br/>past topics")] --> B
  P["config/profile.json<br/>headline · pillars · voice"] --> B
  B --> C["✍️ Writer agent<br/>structured JSON output"]
  C --> Q{"Quality gate<br/>length · links · format"}
  Q -- retry --> C
  Q --> D["🎨 Designer<br/>Mermaid → PNG / PDF carousel"]
  D --> E["📤 LinkedIn API<br/>images/documents + posts"]
  E --> F["📧 Email review link"]
  E --> H
```

> **Works for any profile or company page.** The person or brand lives in `config/profile.json`, `config/style-guide.md` and `config/example-posts.md`. Point `LINKEDIN_AUTHOR_URN` at `urn:li:organization:<id>` and a company page gets a researched, on-brand post every day, with no social media manager needed.

## Tech stack

| Layer | Choice |
|---|---|
| Orchestration / scheduling | GitHub Actions cron (serverless, free); an **n8n** version is in `n8n/` |
| AI | Claude API (`claude-opus-5-5`): server-side **web search + web fetch** tools, adaptive thinking, **structured outputs** (Zod schema), server-side refusal fallback |
| Language | TypeScript on Node 22 |
| Visuals | Playwright (headless Chromium) + Mermaid → PNG infographic / PDF carousel |
| Publishing | LinkedIn REST API: `/rest/images`, `/rest/documents`, `/rest/posts` (versioned, "little text" escaping, hashtags) |
| Notifications | SMTP email (Nodemailer); works with Gmail app passwords |
| State | `data/history.json`, committed back by the workflow so topics never repeat |

## Setup (about 20 minutes, one time)

### 1. Anthropic API key
Create a key at <https://platform.claude.com> → API keys.

### 2. LinkedIn app and token
1. Go to <https://www.linkedin.com/developers/apps> and click **Create app**. LinkedIn requires a Company Page to link the app to; any page you admin works.
2. On the **Products** tab, add **Sign In with LinkedIn using OpenID Connect** and **Share on LinkedIn**.
3. On the **Auth** tab, add the redirect URL `http://localhost:8787/callback`.
4. On your own computer, run:
   ```bash
   npm install
   LINKEDIN_CLIENT_ID=xxx LINKEDIN_CLIENT_SECRET=yyy npm run linkedin:auth
   ```
   Open the printed URL and approve. The script prints `LINKEDIN_ACCESS_TOKEN`, `LINKEDIN_AUTHOR_URN` and `LINKEDIN_TOKEN_EXPIRES_AT`.

> LinkedIn member tokens last **60 days**. The daily email warns you 7 days before expiry. Re-run `npm run linkedin:auth` then and update the two secrets.

### 3. Email (Gmail example)
Turn on 2-step verification, then create an **App password** at <https://myaccount.google.com/apppasswords>.

### 4. GitHub secrets
Go to Repo → **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Example |
|---|---|
| `ANTHROPIC_API_KEY` | `sk-ant-...` |
| `LINKEDIN_ACCESS_TOKEN` | from step 2 |
| `LINKEDIN_AUTHOR_URN` | `urn:li:person:abc123` |
| `LINKEDIN_TOKEN_EXPIRES_AT` | `2027-02-17T07:01:00.000Z` |
| `SMTP_HOST` / `SMTP_PORT` | `smtp.gmail.com` / `465` |
| `SMTP_USER` / `SMTP_PASS` | your Gmail / the app password |
| `EMAIL_TO` | where the review email goes |

Optional **variables**: `CLAUDE_MODEL`, `LINKEDIN_API_VERSION` (defaults to a live `YYYYMM` version), and `LINKEDIN_VISIBILITY` (`PUBLIC` or `CONNECTIONS`).

### 5. Personalise
- `config/profile.json`: paste your real LinkedIn **About** section and adjust the content pillars.
- `config/example-posts.md`: paste 2–4 of your best past posts so the writer copies your voice.
- `.github/workflows/daily-post.yml`: the cron is `1 7 * * *` (12:01 PM at UTC+5). Change it for your time zone.

### 6. Test, then go live
On the **Actions** tab, open **Daily LinkedIn post** → **Run workflow** and tick **Dry run**. You get a preview email and nothing is posted. Run it again without dry run to publish for real. After that it runs by itself every day.

## Run locally

```bash
cp .env.example .env   # fill it in
npm install
npx playwright-core install chromium
npm run local -- --dry-run   # preview only
npm run render:sample                                     # render sample visuals, no API calls
```

Each run writes `output/<date>/research.md`, `post.json`, `post.txt` and the visual. On GitHub these are uploaded as a workflow artifact.

## n8n version

`n8n/linkedin-autoposter.workflow.json` is the same pipeline as a low-code n8n workflow: Schedule → Claude research (web search) → Claude writer (JSON schema) → LinkedIn node → Gmail. Import it in n8n (**Workflows → Import from file**), then attach three credentials: *Header Auth* with `x-api-key` = your Anthropic key, *LinkedIn OAuth2* and *Gmail OAuth2*. Set the recipient on the Gmail node. The n8n flow posts text only; the TypeScript version adds the generated infographic or carousel.

## Project structure

```
src/
  index.ts        pipeline orchestrator (research → write → design → publish → notify)
  agent.ts        Claude research agent (web search/fetch) + writer (structured output, quality gate)
  visual.ts       Mermaid flowchart infographic (PNG) and PDF carousel renderer
  linkedin.ts     LinkedIn Images/Documents upload + Posts API, little-text escaping
  email.ts        review / failure emails
  history.ts      topic memory + pillar rotation
  config.ts       env + profile loading
scripts/
  linkedin-auth.ts  one-time OAuth helper
  render-sample.ts  offline visual test
config/           profile, style guide, example posts (the "brand")
n8n/              importable n8n workflow
.github/workflows/daily-post.yml
```

## Cost

Roughly one research call (about 10 web searches) plus one writing call a day on Claude Opus 5.5. That's a few cents to a few tens of cents per post, depending on how much it reads. Set `CLAUDE_MODEL=claude-sonnet-5-5` to make it cheaper. GitHub Actions is free for this usage.

## Notes and limits
- GitHub's scheduler can start runs a few minutes late at busy times.
- Posting as a **company page** needs LinkedIn's Community Management API (`w_organization_social`), which LinkedIn must approve.
- The model is told to use only facts from the sources it read and to cite official links. You still get every post by email to review.
