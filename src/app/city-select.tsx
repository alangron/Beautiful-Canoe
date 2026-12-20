import { CITIES } from "@/lib/cities";

const COUNTRY_NAMES: Record<string, string> = {
  AT: "Austria",
  AU: "Australia",
  BE: "Belgium",
  CA: "Canada",
  CZ: "Czechia",
  DE: "Germany",
  DK: "Denmark",
  ES: "Spain",
  FR: "France",
  GB: "United Kingdom",
  IE: "Ireland",
  IT: "Italy",
  NL: "Netherlands",
  NO: "Norway",
  NZ: "New Zealand",
  PT: "Portugal",
  SE: "Sweden",
  US: "United States",
};
const countryName = (code: string) => COUNTRY_NAMES[code] ?? code;

/** One section per country, United Kingdom first, then countries A–Z; cities A–Z within each. */
const GROUPS = [...new Set(CITIES.map((c) => c.country))]
  .sort((a, b) => (a === "GB" ? -1 : b === "GB" ? 1 : countryName(a).localeCompare(countryName(b))))
  .map((country) => ({
    country,
    cities: CITIES.filter((c) => c.country === country).sort((a, b) => a.name.localeCompare(b.name)),
  }));

export function CitySelect({ name, required, value }: { name: string; required?: boolean; value?: string | null }) {
  return (
    <select name={name} required={required} defaultValue={value ?? ""}>
      <option value="">{required ? "Choose a city" : "None"}</option>
      {GROUPS.map((g) => (
        <optgroup key={g.country} label={countryName(g.country)}>
          {g.cities.map((c) => (
            <option key={c.key} value={c.key}>
              {c.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
