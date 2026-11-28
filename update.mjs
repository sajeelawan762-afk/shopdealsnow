// Runs every 30 minutes on GitHub Actions. Adds new deals to deals.json,
// removes old ones, and only keeps links to trusted stores.
import { readFile, writeFile } from "node:fs/promises";

const MAX_AGE_DAYS = 7;   // deals older than this are dropped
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
  "mobileciti.com.au": "Mobileciti",
  "ozbargain.com.au": "OzBargain"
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
// Each source returns a list of deals:
// { title, price, was, cat, store, url }  (price/was can be null)
// Turn a source on by setting enabled: true.
const sources = [
  // Read OzBargain's terms of use (or ask them) BEFORE switching this on.
  { name: "OzBargain RSS", enabled: false, run: fromOzBargain },
  // When a retailer approves your affiliate application, add a function
  // here that reads their product feed and returns deals in the same shape.
];

const tag = (s, t) => (s.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [, ""])[1]
  .replace(/<!\[CDATA\[|\]\]>/g, "").trim();
const decode = s => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");
const num = s => parseFloat(String(s).replace(/,/g, ""));

function guessCategory(t) {
  t = t.toLowerCase();
  if (/gift card|voucher|% off|\$\d+ off/.test(t)) return "Vouchers";
  if (/iphone|galaxy|pixel|phone|sim /.test(t)) return "Mobile";
  if (/ps5|xbox|switch|playstation|nintendo/.test(t)) return "Gaming";
  if (/washer|dryer|fridge|dishwasher/.test(t)) return "Appliances";
  if (/vacuum|air fryer|coffee|kettle|plug|camera/.test(t)) return "Home";
  if (/tv|laptop|monitor|headphone|earbuds|ipad|macbook|watch|speaker/.test(t)) return "Tech";
  return "Other";
}

async function fromOzBargain() {
  const res = await fetch("https://www.ozbargain.com.au/deals/feed", {
    headers: { "User-Agent": "ShopDealsBot/1.0 (contact: YOUR_EMAIL_HERE)" }
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const xml = await res.text();
  const out = [];
  for (const item of xml.split("<item>").slice(1)) {
    const full = decode(tag(item, "title"));
    const link = tag(item, "link");
    const at = full.match(/@\s*([^@]+?)\s*$/);       // titles end with "@ Store"
    if (!at) continue;
    const store = Object.values(TRUSTED).find(n => n.toLowerCase() === at[1].toLowerCase());
    if (!store || store === "OzBargain") continue;    // only stores on our list
    const title = full.replace(/\s*@\s*[^@]+$/, "");
    const p = title.match(/\$\s?([\d,]+(?:\.\d+)?)/);
    const w = title.match(/(?:was|rrp|usually)\s*\$\s?([\d,]+(?:\.\d+)?)/i);
    const price = p ? num(p[1]) : null;
    let was = w ? num(w[1]) : null;
    if (was !== null && (price === null || was <= price)) was = null;
    out.push({ title, price, was, cat: guessCategory(title), store, url: link });
  }
  return out;
}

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

const cutoff = Date.now() - MAX_AGE_DAYS * 864e5;
const deals = [...known.values()]
  .filter(d => Date.parse(d.firstSeen) > cutoff)
  .sort((a, b) => Date.parse(b.firstSeen) - Date.parse(a.firstSeen))
  .slice(0, MAX_DEALS);

if (JSON.stringify(deals) !== JSON.stringify(data.deals)) {
  await writeFile(file, JSON.stringify({ updatedAt: new Date().toISOString(), deals }, null, 1));
  console.log(`Updated: ${added} new, ${deals.length} total`);
} else {
  console.log("No changes");
}
