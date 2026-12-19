/**
 * One-time LinkedIn OAuth helper (run on your own computer).
 *
 *   LINKEDIN_CLIENT_ID=... LINKEDIN_CLIENT_SECRET=... npm run linkedin:auth
 *
 * Opens a local callback server, prints the authorization URL, exchanges the code and prints:
 *   LINKEDIN_ACCESS_TOKEN, LINKEDIN_AUTHOR_URN, LINKEDIN_TOKEN_EXPIRES_AT
 * Add those as GitHub Actions secrets. Member tokens last 60 days; re-run this before they expire
 * (the daily email warns you 7 days ahead).
 */
import http from "node:http";
import crypto from "node:crypto";

const clientId = process.env.LINKEDIN_CLIENT_ID;
const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
const port = Number(process.env.PORT ?? 8787);
const redirectUri = `http://localhost:${port}/callback`;
// Add w_organization_social (Community Management API) to post as a company page.
const scopes = (process.env.LINKEDIN_SCOPES ?? "openid profile email w_member_social").split(/\s+/);

if (!clientId || !clientSecret) {
  console.error("Set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET (from https://www.linkedin.com/developers/apps → Auth).");
  process.exit(1);
}

const state = crypto.randomBytes(16).toString("hex");
const authUrl =
  "https://www.linkedin.com/oauth/v2/authorization?" +
  new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirectUri, state, scope: scopes.join(" ") });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", redirectUri);
  if (url.pathname !== "/callback") return void res.writeHead(404).end();
  if (url.searchParams.get("state") !== state) return void res.writeHead(400).end("State mismatch");
  const code = url.searchParams.get("code");
  if (!code) return void res.writeHead(400).end(url.searchParams.get("error_description") ?? "No code");

  try {
    const tokenRes = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, client_secret: clientSecret }),
    });
    const token = (await tokenRes.json()) as { access_token?: string; expires_in?: number; error_description?: string };
    if (!token.access_token) throw new Error(token.error_description ?? JSON.stringify(token));

    const me = (await (await fetch("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${token.access_token}` } })).json()) as { sub: string; name?: string };
    const expiresAt = new Date(Date.now() + (token.expires_in ?? 0) * 1000).toISOString();

    console.log(`\n✅ Authorized as ${me.name ?? me.sub}. Add these GitHub Actions secrets:\n`);
    console.log(`LINKEDIN_ACCESS_TOKEN=${token.access_token}`);
    console.log(`LINKEDIN_AUTHOR_URN=urn:li:person:${me.sub}`);
    console.log(`LINKEDIN_TOKEN_EXPIRES_AT=${expiresAt}\n`);
    console.log("For a company page use LINKEDIN_AUTHOR_URN=urn:li:organization:<page id> instead (needs w_organization_social).");
    res.writeHead(200, { "Content-Type": "text/html" }).end("<h2>Done — return to your terminal.</h2>");
  } catch (e) {
    console.error(e);
    res.writeHead(500).end(String(e));
  } finally {
    server.close();
  }
});

server.listen(port, () => {
  console.log(`Add this redirect URL to your LinkedIn app (Auth tab): ${redirectUri}\n`);
  console.log(`Open this URL in your browser and approve:\n\n${authUrl}\n`);
});
