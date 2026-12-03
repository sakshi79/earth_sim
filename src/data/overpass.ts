export interface OverpassRoad {
  highway: string;
  name: string | null;
  geometry: { lat: number; lon: number }[];
}

export interface OverpassPOI {
  name: string;
  category: string;
  lat: number;
  lon: number;
}

export interface BuildingFootprint {
  outline: { lat: number; lon: number }[];
  height: number;
  minHeight: number;
}

export interface AreaFeature {
  kind: string;
  outline: { lat: number; lon: number }[];
}

export interface OverpassResult {
  roads: OverpassRoad[];
  pois: OverpassPOI[];
  buildings?: BuildingFootprint[];
  areas?: AreaFeature[];
}

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

/** Fetch roads and POIs in a single Overpass query to reduce rate-limit pressure. */
export async function queryOverpass(south: number, west: number, north: number, east: number): Promise<OverpassResult> {
  const bbox = `${south},${west},${north},${east}`;
  const body = `[out:json][timeout:25];(
    way["highway"~"motorway|trunk|primary|secondary|tertiary|residential|unclassified|path|track|footway|cycleway|service|living_street|pedestrian|bridleway"](${bbox});
    node["name"]["tourism"~"viewpoint|attraction|museum|information"](${bbox});
    node["name"]["natural"~"peak|cliff|cave_entrance|spring|waterfall|beach|bay|cape|volcano"](${bbox});
    node["name"]["amenity"~"place_of_worship|shelter"](${bbox});
    node["name"]["historic"](${bbox});
    node["name"]["place"~"hamlet|village|town|city|suburb|neighbourhood|locality"](${bbox});
  );out geom;`;

  const data = (await queryWithRetry(body)) as {
    elements?: {
      type: string;
      tags?: Record<string, string>;
      geometry?: { lat: number; lon: number }[];
      lat?: number;
      lon?: number;
    }[];
  };
  const elements = data.elements ?? [];

  const roads: OverpassRoad[] = elements
    .filter((e) => e.type === 'way' && e.geometry)
    .map((e) => ({
      highway: e.tags?.highway ?? 'unclassified',
      name: e.tags?.name ?? null,
      geometry: e.geometry!,
    }));

  const pois: OverpassPOI[] = elements
    .filter((e) => e.type === 'node' && e.tags?.name)
    .map((e) => ({
      name: e.tags!.name!,
      category: e.tags!.tourism ?? e.tags!.natural ?? e.tags!.amenity ?? e.tags!.historic ?? e.tags!.place ?? 'other',
      lat: e.lat!,
      lon: e.lon!,
    }));

  return { roads, pois };
}

async function queryWithRetry(body: string): Promise<unknown> {
  let lastError: Error | null = null;
  for (const endpoint of ENDPOINTS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 3000 * attempt));
        const response = await fetch(endpoint, {
          method: 'POST',
          body: `data=${encodeURIComponent(body)}`,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          signal: AbortSignal.timeout(30_000),
        });
        if (response.status === 429 || response.status === 504) continue;
        if (!response.ok) throw new Error(`Overpass ${response.status}`);
        return response.json();
      } catch (e) {
        lastError = e as Error;
      }
    }
  }
  throw lastError ?? new Error('All Overpass endpoints failed');
}
