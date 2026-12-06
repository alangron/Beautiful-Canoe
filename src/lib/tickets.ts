/**
 * Ticket referral links. Each rule says: when a ticket URL's host ends with
 * `host`, wrap it with `template`, where `{url}` is the original URL
 * (encoded). Set AFFILIATE_RULES to a JSON array, for example:
 *
 *   [{"host":"ticketmaster.co.uk","template":"https://example.prf.hn/click/camref:ABC/destination:{url}"}]
 *
 * Use `{raw}` instead for the unencoded URL, e.g. to add a tracking parameter:
 *
 *   [{"host":"skiddle.com","template":"{raw}?sktag=12345"}]
 *
 * The real templates come from each programme (Impact, Awin, Skiddle) once
 * you are approved. With no rules, plain links are used.
 */
export type AffiliateRule = { host: string; template: string };

export function parseRules(json: string | undefined): AffiliateRule[] {
  if (!json) return [];
  try {
    const rules = JSON.parse(json);
    return Array.isArray(rules)
      ? rules.filter((r) => typeof r?.host === "string" && typeof r?.template === "string")
      : [];
  } catch {
    return [];
  }
}

/** Never link to resale marketplaces, even when they are the only link found. */
const BLOCKED = ["viagogo.", "stubhub.", "seatgeek.", "vividseats."];

export function ticketLink(url: string | null | undefined, rules: AffiliateRule[]): string | null {
  if (!url) return null;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (BLOCKED.some((b) => host.includes(b))) return null;
  const rule = rules.find((r) => host === r.host || host.endsWith(`.${r.host}`));
  if (!rule) return url;
  if (rule.template.includes("{raw}")) {
    // Joins a tracking parameter with & when the URL already has a query string.
    const [before, after] = rule.template.split("{raw}");
    return before + url + (after.startsWith("?") && url.includes("?") ? `&${after.slice(1)}` : after);
  }
  return rule.template.replace("{url}", encodeURIComponent(url));
}

export function affiliateRules(): AffiliateRule[] {
  return parseRules(process.env.AFFILIATE_RULES);
}
