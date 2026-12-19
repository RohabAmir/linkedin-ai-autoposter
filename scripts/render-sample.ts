/** Renders both visual formats from a sample post, with no API calls. `npm run render:sample` */
import path from "node:path";
import { loadProfile, OUTPUT_DIR } from "../src/config.js";
import { renderVisual } from "../src/visual.js";
import type { GeneratedPost } from "../src/agent.js";

const sample: GeneratedPost = {
  topic: "MCP architecture & lifecycle",
  pillar: "AI agents and agentic architectures (MCP, tool use, multi-agent, evals)",
  keywords: ["mcp", "model context protocol", "agents"],
  post_text: "sample",
  references: [{ title: "Model Context Protocol", url: "https://modelcontextprotocol.io" }],
  format: "image",
  visual: {
    title: "MCP: how AI apps talk to tools",
    subtitle: "Host → Client → Server, and the lifecycle behind every connection",
    mermaid: `flowchart LR
  H["Host app (IDE, chat)"] --> C["MCP client"]
  C -->|"initialize"| S["MCP server"]
  S -->|"capabilities"| C
  C --> O["Operation: tools, resources, prompts"]
  O --> X["Shutdown"]`,
    key_points: [
      { emoji: "🧩", heading: "One protocol, any tool", detail: "Servers expose tools, resources and prompts over JSON-RPC." },
      { emoji: "🤝", heading: "Capability negotiation", detail: "Client and server agree on features during initialize." },
      { emoji: "🔐", heading: "Auth built in", detail: "Remote servers use OAuth-based authorization." },
    ],
    slides: [
      { heading: "What is MCP?", bullets: ["An open protocol connecting AI apps to tools and data", "Think USB-C for LLM integrations"] },
      { heading: "Architecture", bullets: ["Host runs one client per server", "Servers expose tools, resources, prompts"] },
      { heading: "Lifecycle", bullets: ["Initialize & negotiate capabilities", "Operate", "Shutdown cleanly"] },
    ],
  },
};

const profile = loadProfile();
const dir = path.join(OUTPUT_DIR, "sample");
console.log(await renderVisual(sample, profile, dir));
console.log(await renderVisual({ ...sample, format: "carousel" }, profile, dir));
