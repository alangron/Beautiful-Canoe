import { CITIES } from "@/lib/cities";

export function CitySelect({ name, required, value }: { name: string; required?: boolean; value?: string | null }) {
  return (
    <select name={name} required={required} defaultValue={value ?? ""}>
      <option value="">{required ? "Choose a city" : "None"}</option>
      {CITIES.map((c) => (
        <option key={c.key} value={c.key}>
          {c.name}
        </option>
      ))}
    </select>
  );
}
