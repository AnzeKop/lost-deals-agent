// Try the research tool on its own.
//   npm run facts -- northgate-utilities.example      (demo data)
//   COMPANY_DATA=web npm run facts -- hubspot.com     (a real company, through web search)
import "../src/env.ts";
import { lookup } from "../src/tools/company-facts.ts";

const domain = process.argv[2];
if (!domain) throw new Error("Usage: npm run facts -- <company domain>");
console.log(await lookup(domain.toLowerCase()));
