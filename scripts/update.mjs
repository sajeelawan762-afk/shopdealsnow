// Runs every 30 minutes on GitHub Actions.
// It keeps deals.json tidy: removes expired deals and any link that is not
// on the trusted list. New sources (affiliate feeds) plug in below.
import { readFile, writeFile } from "node:fs/promises";

const MAX_AGE_DAYS = 7;   // deals with no "expires" date are dropped after this
const MAX_DEALS = 300;

// THE ALLOWLIST (same as the website). Add retailers here.
const TRUSTED = {
  "jbhifi.com.au": "JB Hi-Fi",
  "officeworks.com.au": "Officeworks",
  "amazon.com.au": "Amazon AU",
  "kmart.com.au": "Kmart",
  "bunnings.com.au": "Bunnings",
  "woolworths.com.au": "Woolworths",
  "coles.com.au": "Coles",
  "harveynorman.com.au": "Harvey Norman",
  "thegoodguys.com.au": "The Good Guys",
  "mobileciti.com.au": "Mobileciti"
};

function checkUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return null;
    const h = u.hostname.toLowerCase();
    for (const d in TRUSTED) if (h === d || h.endsWith("." + d)) return TRUSTED[d];
  } catch (e) {}
  return null;
}

// ---------- SOURCES ----------
// Each source is an async function returning deals shaped like:
// { title, price, was, cat, store, url }   (price/was can be null)
// When a retailer approves your affiliate application, write a function that
// reads their product feed, add it here, and set enabled: true.
const sources = [
  // { name: "Example affiliate feed", enabled: false, run: async () => [] },
];

// ---------- MAIN ----------
const file = new URL("../deals.json", import.meta.url);
const data = JSON.parse(await readFile(file, "utf8"));
const known = new Map(data.deals.map(d => [d.url, d]));
let added = 0;

for (const s of sources) {
  if (!s.enabled) continue;
  try {
    for (const d of await s.run()) {
      if (!checkUrl(d.url)) continue;                 // scam protection
      if (!known.has(d.url)) {
        known.set(d.url, { ...d, firstSeen: new Date().toISOString() });
        added++;
      }
    }
  } catch (e) {
    console.error(`${s.name} failed:`, e.message);    // one bad source never breaks the rest
  }
}

const now = Date.now();
const deals = [...known.values()]
  .filter(d => checkUrl(d.url))
  .filter(d => d.expires ? Date.parse(d.expires) > now : Date.parse(d.firstSeen) > now - MAX_AGE_DAYS * 864e5)
  .sort((a, b) => Date.parse(b.firstSeen) - Date.parse(a.firstSeen))
  .slice(0, MAX_DEALS);

if (JSON.stringify(deals) !== JSON.stringify(data.deals)) {
  await writeFile(file, JSON.stringify({ updatedAt: new Date().toISOString(), deals }, null, 1));
  console.log(`Updated: ${added} new, ${deals.length} total`);
} else {
  console.log("No changes");
}
