import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { AreaFeature, BuildingFootprint, OverpassPOI, OverpassResult, OverpassRoad } from './overpass.ts';

const TILEJSON_URL = 'https://tiles.openfreemap.org/planet';

let tileTemplate: string | null = null;

async function getTileUrl(): Promise<string> {
  if (tileTemplate) return tileTemplate;
  const res = await fetch(TILEJSON_URL, { signal: AbortSignal.timeout(10_000) });
  const json = (await res.json()) as { tiles?: string[] };
  tileTemplate = json.tiles?.[0] ?? '';
  if (!tileTemplate) throw new Error('No tile URL in TileJSON');
  return tileTemplate;
}

function tileCoords(lat: number, lon: number, z: number): { x: number; y: number } {
  const n = 1 << z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n);
  return { x, y };
}

async function fetchTile(template: string, z: number, x: number, y: number): Promise<VectorTile | null> {
  const url = template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0) return null;
    return new VectorTile(new PbfReader(buf));
  } catch (e) {
    console.warn(`Tile ${z}/${x}/${y} failed:`, e);
    return null;
  }
}

const LATIN_RE = /[a-zA-Z]/;

function englishName(props: Record<string, unknown>): string | null {
  const en = (props['name:en'] as string) ?? (props.name_en as string) ?? (props.name_int as string) ?? null;
  if (en) return en;
  const fallback = props.name as string | undefined;
  if (fallback && LATIN_RE.test(fallback)) return fallback;
  return null;
}

const ROAD_CLASSES = new Set([
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary',
  'minor', 'service', 'track', 'path', 'raceway',
]);

const CLASS_TO_HIGHWAY: Record<string, string> = {
  motorway: 'motorway', trunk: 'trunk', primary: 'primary',
  secondary: 'secondary', tertiary: 'tertiary', minor: 'residential',
  service: 'service', track: 'track', path: 'path', raceway: 'service',
};

/** Fetch vector tiles covering a bounding box and extract roads + POIs. */
export async function queryVectorTiles(
  south: number, west: number, north: number, east: number,
): Promise<OverpassResult> {
  const z = 13;
  const template = await getTileUrl();
  const nw = tileCoords(north, west, z);
  const se = tileCoords(south, east, z);

  const fetches: Promise<{ tile: VectorTile | null; tx: number; ty: number }>[] = [];
  for (let tx = nw.x; tx <= se.x; tx++) {
    for (let ty = nw.y; ty <= se.y; ty++) {
      fetches.push(fetchTile(template, z, tx, ty).then((tile) => ({ tile, tx, ty })));
    }
  }
  const tiles = await Promise.all(fetches);

  const roads: OverpassRoad[] = [];
  const pois: OverpassPOI[] = [];
  const buildings: BuildingFootprint[] = [];
  const areas: AreaFeature[] = [];

  for (const { tile, tx, ty } of tiles) {
    if (!tile) continue;

    const transport = tile.layers.transportation;
    if (transport) {
      for (let i = 0; i < transport.length; i++) {
        const f = transport.feature(i);
        if (f.type !== 2) continue;
        const cls = String(f.properties.class ?? '');
        if (!ROAD_CLASSES.has(cls)) continue;
        const geo = f.toGeoJSON(tx, ty, z);
        const highway = CLASS_TO_HIGHWAY[cls] ?? 'unclassified';
        const name = englishName(f.properties);
        if (geo.geometry.type === 'LineString') {
          roads.push({
            highway, name,
            geometry: (geo.geometry.coordinates as [number, number][]).map(([lon, lat]) => ({ lat, lon })),
          });
        } else if (geo.geometry.type === 'MultiLineString') {
          for (const line of geo.geometry.coordinates as [number, number][][]) {
            roads.push({
              highway, name,
              geometry: line.map(([lon, lat]) => ({ lat, lon })),
            });
          }
        }
      }
    }

    const poiLayer = tile.layers.poi;
    if (poiLayer) {
      for (let i = 0; i < poiLayer.length; i++) {
        const f = poiLayer.feature(i);
        if (f.type !== 1) continue;
        const name = englishName(f.properties);
        if (!name) continue;
        const geo = f.toGeoJSON(tx, ty, z);
        if (geo.geometry.type !== 'Point') continue;
        const [lon, lat] = geo.geometry.coordinates as [number, number];
        pois.push({ name, category: String(f.properties.class ?? 'other'), lat, lon });
      }
    }

    const buildingLayer = tile.layers.building;
    if (buildingLayer) {
      for (let i = 0; i < buildingLayer.length; i++) {
        const f = buildingLayer.feature(i);
        if (f.type !== 3) continue;
        const geo = f.toGeoJSON(tx, ty, z);
        const height = Number(f.properties.render_height) || 12;
        const minHeight = Number(f.properties.render_min_height) || 0;
        const addRing = (ring: [number, number][]) => {
          if (ring.length < 4) return;
          buildings.push({
            outline: ring.map(([lon, lat]) => ({ lat, lon })),
            height,
            minHeight,
          });
        };
        if (geo.geometry.type === 'Polygon') {
          addRing((geo.geometry.coordinates as [number, number][][])[0]);
        } else if (geo.geometry.type === 'MultiPolygon') {
          for (const poly of geo.geometry.coordinates as [number, number][][][]) {
            addRing(poly[0]);
          }
        }
        // Named buildings become POI labels
        const bName = englishName(f.properties);
        if (bName && geo.geometry.type === 'Polygon') {
          const coords = (geo.geometry.coordinates as [number, number][][])[0];
          let clon = 0, clat = 0;
          for (const [lon, lat] of coords) { clon += lon; clat += lat; }
          clon /= coords.length; clat /= coords.length;
          pois.push({ name: bName, category: 'building', lat: clat, lon: clon });
        }
      }
    }

    // Area features: water, landcover, landuse, park
    const extractAreas = (layerName: string, kindFn: (props: Record<string, unknown>) => string | null) => {
      const layer = tile.layers[layerName];
      if (!layer) return;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        if (f.type !== 3) continue;
        const kind = kindFn(f.properties);
        if (!kind) continue;
        const geo = f.toGeoJSON(tx, ty, z);
        const addRing = (ring: [number, number][]) => {
          if (ring.length < 4) return;
          areas.push({ kind, outline: ring.map(([lon, lat]) => ({ lat, lon })) });
        };
        if (geo.geometry.type === 'Polygon') {
          addRing((geo.geometry.coordinates as [number, number][][])[0]);
        } else if (geo.geometry.type === 'MultiPolygon') {
          for (const poly of geo.geometry.coordinates as [number, number][][][]) {
            addRing(poly[0]);
          }
        }
      }
    };

    extractAreas('water', (p) => {
      const cls = String(p.class ?? '');
      return cls === 'ocean' || cls === 'lake' || cls === 'river' || cls === 'pond'
        || cls === 'dock' || cls === 'swimming_pool' || !cls ? 'water' : null;
    });
    extractAreas('landcover', (p) => {
      const sub = String(p.subclass ?? p.class ?? '');
      if (sub === 'wood' || sub === 'forest') return 'forest';
      if (sub === 'grass' || sub === 'grassland' || sub === 'meadow' || sub === 'park' || sub === 'golf_course') return 'grass';
      if (sub === 'farmland') return 'farmland';
      if (sub === 'sand' || sub === 'beach') return 'sand';
      if (sub === 'wetland' || sub === 'marsh' || sub === 'bog' || sub === 'swamp') return 'wetland';
      if (sub === 'rock' || sub === 'bare_rock' || sub === 'scree') return 'rock';
      if (sub === 'ice' || sub === 'glacier') return 'ice';
      if (sub === 'scrub') return 'scrub';
      return 'grass';
    });
    extractAreas('landuse', (p) => {
      const cls = String(p.class ?? '');
      if (cls === 'residential') return 'residential';
      if (cls === 'commercial' || cls === 'retail') return 'commercial';
      if (cls === 'industrial') return 'industrial';
      if (cls === 'school' || cls === 'university' || cls === 'college') return 'school';
      if (cls === 'hospital') return 'hospital';
      if (cls === 'cemetery') return 'cemetery';
      if (cls === 'pitch' || cls === 'playground' || cls === 'stadium' || cls === 'track') return 'grass';
      if (cls === 'railway') return 'industrial';
      if (cls === 'zoo' || cls === 'theme_park') return 'park';
      if (cls === 'parking') return 'parking';
      if (cls === 'garages') return 'parking';
      return null;
    });
    extractAreas('park', () => 'park');

    // Aeroway polygons (runways, taxiways, aprons)
    extractAreas('aeroway', (p) => {
      const cls = String(p.class ?? '');
      if (cls === 'runway' || cls === 'taxiway' || cls === 'apron') return 'aeroway';
      return null;
    });

    // Waterway lines (rivers, streams, canals) → rendered as blue road ribbons
    const waterwayLayer = tile.layers.waterway;
    if (waterwayLayer) {
      for (let i = 0; i < waterwayLayer.length; i++) {
        const f = waterwayLayer.feature(i);
        if (f.type !== 2) continue;
        const cls = String(f.properties.class ?? '');
        const highway = cls === 'river' ? 'waterway_river' : cls === 'canal' ? 'waterway_canal' : 'waterway_stream';
        const geo = f.toGeoJSON(tx, ty, z);
        const name = englishName(f.properties);
        const addLine = (coords: [number, number][]) => {
          roads.push({ highway, name, geometry: coords.map(([lon, lat]) => ({ lat, lon })) });
        };
        if (geo.geometry.type === 'LineString') {
          addLine(geo.geometry.coordinates as [number, number][]);
        } else if (geo.geometry.type === 'MultiLineString') {
          for (const line of geo.geometry.coordinates as [number, number][][]) addLine(line);
        }
      }
    }

    // Place labels
    const placeLayer = tile.layers.place;
    if (placeLayer) {
      for (let i = 0; i < placeLayer.length; i++) {
        const f = placeLayer.feature(i);
        if (f.type !== 1) continue;
        const name = englishName(f.properties);
        if (!name) continue;
        const cls = String(f.properties.class ?? '');
        if (!['city', 'town', 'village', 'hamlet', 'suburb', 'neighbourhood'].includes(cls)) continue;
        const geo = f.toGeoJSON(tx, ty, z);
        if (geo.geometry.type !== 'Point') continue;
        const [lon, lat] = geo.geometry.coordinates as [number, number];
        pois.push({ name, category: cls, lat, lon });
      }
    }

    // Mountain peaks, volcanoes, saddles
    const peakLayer = tile.layers.mountain_peak;
    if (peakLayer) {
      for (let i = 0; i < peakLayer.length; i++) {
        const f = peakLayer.feature(i);
        if (f.type !== 1) continue;
        const name = englishName(f.properties);
        if (!name) continue;
        const geo = f.toGeoJSON(tx, ty, z);
        if (geo.geometry.type !== 'Point') continue;
        const [lon, lat] = geo.geometry.coordinates as [number, number];
        const ele = f.properties.ele ? ` (${Math.round(Number(f.properties.ele))}m)` : '';
        pois.push({ name: name + ele, category: String(f.properties.class ?? 'peak'), lat, lon });
      }
    }

    // Water body names (lakes, bays, seas)
    const waterNameLayer = tile.layers.water_name;
    if (waterNameLayer) {
      for (let i = 0; i < waterNameLayer.length; i++) {
        const f = waterNameLayer.feature(i);
        const name = englishName(f.properties);
        if (!name) continue;
        const geo = f.toGeoJSON(tx, ty, z);
        let lon: number, lat: number;
        if (geo.geometry.type === 'Point') {
          [lon, lat] = geo.geometry.coordinates as [number, number];
        } else if (geo.geometry.type === 'LineString') {
          const coords = geo.geometry.coordinates as [number, number][];
          const mid = coords[Math.floor(coords.length / 2)];
          [lon, lat] = mid;
        } else continue;
        pois.push({ name, category: String(f.properties.class ?? 'lake'), lat, lon });
      }
    }

    // Aerodrome labels (airports)
    const aerodromeLayer = tile.layers.aerodrome_label;
    // Road name labels from transportation_name layer
    const transNameLayer = tile.layers.transportation_name;
    if (transNameLayer) {
      for (let i = 0; i < transNameLayer.length; i++) {
        const f = transNameLayer.feature(i);
        if (f.type !== 2) continue;
        const name = englishName(f.properties);
        if (!name) continue;
        const cls = String(f.properties.class ?? '');
        if (cls === 'path' || cls === 'track' || cls === 'service') continue;
        const geo = f.toGeoJSON(tx, ty, z);
        if (geo.geometry.type !== 'LineString') continue;
        const coords = geo.geometry.coordinates as [number, number][];
        const mid = coords[Math.floor(coords.length / 2)];
        const [lon, lat] = mid;
        pois.push({ name, category: 'road_name', lat, lon });
      }
    }

    // Housenumber labels
    const housenumberLayer = tile.layers.housenumber;
    if (housenumberLayer) {
      for (let i = 0; i < housenumberLayer.length; i++) {
        const f = housenumberLayer.feature(i);
        if (f.type !== 1) continue;
        const num = String(f.properties.housenumber ?? '');
        if (!num || !LATIN_RE.test(num)) continue;
        const geo = f.toGeoJSON(tx, ty, z);
        if (geo.geometry.type !== 'Point') continue;
        const [lon, lat] = geo.geometry.coordinates as [number, number];
        pois.push({ name: num, category: 'housenumber', lat, lon });
      }
    }

    if (aerodromeLayer) {
      for (let i = 0; i < aerodromeLayer.length; i++) {
        const f = aerodromeLayer.feature(i);
        if (f.type !== 1) continue;
        const name = englishName(f.properties);
        if (!name) continue;
        const geo = f.toGeoJSON(tx, ty, z);
        if (geo.geometry.type !== 'Point') continue;
        const [lon, lat] = geo.geometry.coordinates as [number, number];
        const iata = f.properties.iata ? ` (${f.properties.iata})` : '';
        pois.push({ name: name + iata, category: 'airport', lat, lon });
      }
    }
  }

  return { roads, pois, buildings, areas };
}
