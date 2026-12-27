export type City = { key: string; name: string; country: string; lat: number; lon: number };

/**
 * Cities readers can pick. Gigs within RADIUS_KM of a city count as that city.
 * Add more here; keys must stay stable once readers have picked them.
 */
export const CITIES: City[] = [
  // UK and Ireland
  { key: "sheffield", name: "Sheffield", country: "GB", lat: 53.3811, lon: -1.4701 },
  { key: "leeds", name: "Leeds", country: "GB", lat: 53.8008, lon: -1.5491 },
  { key: "manchester", name: "Manchester", country: "GB", lat: 53.4808, lon: -2.2426 },
  { key: "london", name: "London", country: "GB", lat: 51.5074, lon: -0.1278 },
  { key: "birmingham", name: "Birmingham", country: "GB", lat: 52.4862, lon: -1.8904 },
  { key: "bristol", name: "Bristol", country: "GB", lat: 51.4545, lon: -2.5879 },
  { key: "glasgow", name: "Glasgow", country: "GB", lat: 55.8642, lon: -4.2518 },
  { key: "edinburgh", name: "Edinburgh", country: "GB", lat: 55.9533, lon: -3.1883 },
  { key: "liverpool", name: "Liverpool", country: "GB", lat: 53.4084, lon: -2.9916 },
  { key: "newcastle", name: "Newcastle", country: "GB", lat: 54.9783, lon: -1.6178 },
  { key: "nottingham", name: "Nottingham", country: "GB", lat: 52.9548, lon: -1.1581 },
  { key: "brighton", name: "Brighton", country: "GB", lat: 50.8225, lon: -0.1372 },
  { key: "cardiff", name: "Cardiff", country: "GB", lat: 51.4816, lon: -3.1791 },
  { key: "belfast", name: "Belfast", country: "GB", lat: 54.5973, lon: -5.9301 },
  { key: "cambridge", name: "Cambridge", country: "GB", lat: 52.2053, lon: 0.1218 },
  { key: "oxford", name: "Oxford", country: "GB", lat: 51.752, lon: -1.2577 },
  { key: "leicester", name: "Leicester", country: "GB", lat: 52.6369, lon: -1.1398 },
  { key: "york", name: "York", country: "GB", lat: 53.959, lon: -1.0815 },
  { key: "hull", name: "Hull", country: "GB", lat: 53.7676, lon: -0.3274 },
  { key: "norwich", name: "Norwich", country: "GB", lat: 52.6309, lon: 1.2974 },
  { key: "southampton", name: "Southampton", country: "GB", lat: 50.9097, lon: -1.4044 },
  { key: "bath", name: "Bath", country: "GB", lat: 51.3811, lon: -2.359 },
  { key: "exeter", name: "Exeter", country: "GB", lat: 50.7184, lon: -3.5339 },
  { key: "aberdeen", name: "Aberdeen", country: "GB", lat: 57.1497, lon: -2.0943 },
  { key: "dublin", name: "Dublin", country: "IE", lat: 53.3498, lon: -6.2603 },
  // Europe
  { key: "paris", name: "Paris", country: "FR", lat: 48.8566, lon: 2.3522 },
  { key: "berlin", name: "Berlin", country: "DE", lat: 52.52, lon: 13.405 },
  { key: "amsterdam", name: "Amsterdam", country: "NL", lat: 52.3676, lon: 4.9041 },
  { key: "brussels", name: "Brussels", country: "BE", lat: 50.8503, lon: 4.3517 },
  { key: "copenhagen", name: "Copenhagen", country: "DK", lat: 55.6761, lon: 12.5683 },
  { key: "stockholm", name: "Stockholm", country: "SE", lat: 59.3293, lon: 18.0686 },
  { key: "oslo", name: "Oslo", country: "NO", lat: 59.9139, lon: 10.7522 },
  { key: "barcelona", name: "Barcelona", country: "ES", lat: 41.3874, lon: 2.1686 },
  { key: "madrid", name: "Madrid", country: "ES", lat: 40.4168, lon: -3.7038 },
  { key: "lisbon", name: "Lisbon", country: "PT", lat: 38.7223, lon: -9.1393 },
  { key: "milan", name: "Milan", country: "IT", lat: 45.4642, lon: 9.19 },
  { key: "prague", name: "Prague", country: "CZ", lat: 50.0755, lon: 14.4378 },
  { key: "vienna", name: "Vienna", country: "AT", lat: 48.2082, lon: 16.3738 },
  // North America
  { key: "new-york", name: "New York", country: "US", lat: 40.7128, lon: -74.006 },
  { key: "los-angeles", name: "Los Angeles", country: "US", lat: 34.0522, lon: -118.2437 },
  { key: "chicago", name: "Chicago", country: "US", lat: 41.8781, lon: -87.6298 },
  { key: "san-francisco", name: "San Francisco", country: "US", lat: 37.7749, lon: -122.4194 },
  { key: "seattle", name: "Seattle", country: "US", lat: 47.6062, lon: -122.3321 },
  { key: "austin", name: "Austin", country: "US", lat: 30.2672, lon: -97.7431 },
  { key: "philadelphia", name: "Philadelphia", country: "US", lat: 39.9526, lon: -75.1652 },
  { key: "boston", name: "Boston", country: "US", lat: 42.3601, lon: -71.0589 },
  { key: "washington-dc", name: "Washington, DC", country: "US", lat: 38.9072, lon: -77.0369 },
  { key: "baltimore", name: "Baltimore", country: "US", lat: 39.2904, lon: -76.6122 },
  { key: "pittsburgh", name: "Pittsburgh", country: "US", lat: 40.4406, lon: -79.9959 },
  { key: "buffalo", name: "Buffalo", country: "US", lat: 42.8864, lon: -78.8784 },
  { key: "richmond-va", name: "Richmond, VA", country: "US", lat: 37.5407, lon: -77.436 },
  { key: "raleigh", name: "Raleigh", country: "US", lat: 35.7796, lon: -78.6382 },
  { key: "charlotte", name: "Charlotte", country: "US", lat: 35.2271, lon: -80.8431 },
  { key: "atlanta", name: "Atlanta", country: "US", lat: 33.749, lon: -84.388 },
  { key: "orlando", name: "Orlando", country: "US", lat: 28.5383, lon: -81.3792 },
  { key: "tampa", name: "Tampa", country: "US", lat: 27.9506, lon: -82.4572 },
  { key: "miami", name: "Miami", country: "US", lat: 25.7617, lon: -80.1918 },
  { key: "nashville", name: "Nashville", country: "US", lat: 36.1627, lon: -86.7816 },
  { key: "new-orleans", name: "New Orleans", country: "US", lat: 29.9511, lon: -90.0715 },
  { key: "cleveland", name: "Cleveland", country: "US", lat: 41.4993, lon: -81.6944 },
  { key: "columbus", name: "Columbus, OH", country: "US", lat: 39.9612, lon: -82.9988 },
  { key: "cincinnati", name: "Cincinnati", country: "US", lat: 39.1031, lon: -84.512 },
  { key: "detroit", name: "Detroit", country: "US", lat: 42.3314, lon: -83.0458 },
  { key: "indianapolis", name: "Indianapolis", country: "US", lat: 39.7684, lon: -86.1581 },
  { key: "milwaukee", name: "Milwaukee", country: "US", lat: 43.0389, lon: -87.9065 },
  { key: "minneapolis", name: "Minneapolis", country: "US", lat: 44.9778, lon: -93.265 },
  { key: "st-louis", name: "St. Louis", country: "US", lat: 38.627, lon: -90.1994 },
  { key: "kansas-city", name: "Kansas City", country: "US", lat: 39.0997, lon: -94.5786 },
  { key: "dallas", name: "Dallas", country: "US", lat: 32.7767, lon: -96.797 },
  { key: "houston", name: "Houston", country: "US", lat: 29.7604, lon: -95.3698 },
  { key: "san-antonio", name: "San Antonio", country: "US", lat: 29.4241, lon: -98.4936 },
  { key: "denver", name: "Denver", country: "US", lat: 39.7392, lon: -104.9903 },
  { key: "salt-lake-city", name: "Salt Lake City", country: "US", lat: 40.7608, lon: -111.891 },
  { key: "phoenix", name: "Phoenix", country: "US", lat: 33.4484, lon: -112.074 },
  { key: "las-vegas", name: "Las Vegas", country: "US", lat: 36.1716, lon: -115.1391 },
  { key: "san-diego", name: "San Diego", country: "US", lat: 32.7157, lon: -117.1611 },
  { key: "sacramento", name: "Sacramento", country: "US", lat: 38.5816, lon: -121.4944 },
  { key: "portland", name: "Portland, OR", country: "US", lat: 45.5152, lon: -122.6784 },
  { key: "vancouver", name: "Vancouver", country: "CA", lat: 49.2827, lon: -123.1207 },
  { key: "ottawa", name: "Ottawa", country: "CA", lat: 45.4215, lon: -75.6972 },
  { key: "calgary", name: "Calgary", country: "CA", lat: 51.0447, lon: -114.0719 },
  { key: "toronto", name: "Toronto", country: "CA", lat: 43.6532, lon: -79.3832 },
  { key: "montreal", name: "Montreal", country: "CA", lat: 45.5019, lon: -73.5674 },
  // Oceania
  { key: "sydney", name: "Sydney", country: "AU", lat: -33.8688, lon: 151.2093 },
  { key: "melbourne", name: "Melbourne", country: "AU", lat: -37.8136, lon: 144.9631 },
  { key: "auckland", name: "Auckland", country: "NZ", lat: -36.8485, lon: 174.7633 },
];

export const RADIUS_KM = 35;

export function cityByKey(key: string | null | undefined): City | undefined {
  return CITIES.find((c) => c.key === key);
}

export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** The reader city a gig belongs to, if any. Falls back to name match when there are no coordinates. */
export function matchCity(
  gig: { lat: number | null; lon: number | null; city: string },
  cities: City[],
): City | undefined {
  if (gig.lat != null && gig.lon != null) {
    const pt = { lat: gig.lat, lon: gig.lon };
    return cities.find((c) => distanceKm(c, pt) <= RADIUS_KM);
  }
  const name = gig.city.trim().toLowerCase();
  return cities.find((c) => c.name.toLowerCase() === name);
}
