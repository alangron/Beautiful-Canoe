/**
 * Ticket referral links. Each rule says: when a ticket URL's host ends with
 * `host`, wrap it with `template`, where `{url}` is the original URL
 * (encoded). Set AFFILIATE_RULES to a JSON array, for example:
 *
 *   [{"host":"ticketmaster.co.uk","template":"https://example.prf.hn/click/camref:ABC/destination:{url}"}]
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
  return rule ? rule.template.replace("{url}", encodeURIComponent(url)) : url;
}

export function affiliateRules(): AffiliateRule[] {
  return parseRules(process.env.AFFILIATE_RULES);
}
