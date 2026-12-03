import * as THREE from 'three';
import type { OverpassPOI } from '../data/overpass.ts';
import type { TerrainWindow } from './terrainWindow.ts';
import { latLonToLocal } from './terrainWindow.ts';

const ICON: Record<string, string> = {
  peak: '▲',
  volcano: '🌋',
  viewpoint: '👁',
  waterfall: '💧',
  cave_entrance: '◉',
  place_of_worship: '⛪',
  attraction: '★',
  museum: '🏛',
  village: '●',
  town: '●',
  city: '●',
  hamlet: '·',
  suburb: '·',
  airport: '✈',
  lake: '~',
  sea: '~',
  ocean: '~',
  building: '■',
  road_name: '',
  housenumber: '',
  parking: 'P',
};

const VIEW_DISTANCE: Record<string, number> = {
  city: 2000,
  town: 1500,
  village: 1000,
  suburb: 500,
  neighbourhood: 350,
  hamlet: 400,
  locality: 300,
  peak: 2000,
  volcano: 2500,
  airport: 2500,
  lake: 1500,
  sea: 3000,
  ocean: 3000,
  building: 500,
  school: 600,
  hospital: 800,
  college: 600,
  library: 500,
  theatre: 500,
  cinema: 400,
  place_of_worship: 400,
  museum: 600,
  attraction: 600,
  viewpoint: 800,
  station: 600,
  bus_stop: 250,
  road_name: 300,
  housenumber: 150,
  parking: 400,
};

/** Floating name labels for notable landmarks. */
export class POILabels {
  readonly group = new THREE.Group();
  private readonly sprites: THREE.Sprite[] = [];

  constructor(pois: OverpassPOI[], w: TerrainWindow, heightAt: (x: number, z: number) => number) {
    const seen = new Set<string>();
    for (const poi of pois) {
      const precision = poi.category === 'road_name' ? 2 : 4;
      const key = `${poi.name}@${poi.lat.toFixed(precision)},${poi.lon.toFixed(precision)}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const { x, z } = latLonToLocal(w, poi.lat, poi.lon);
      const y = heightAt(x, z) + labelHeight(poi.category);
      const icon = ICON[poi.category] ?? '•';
      const label = icon ? `${icon} ${poi.name}` : poi.name;
      const sprite = createLabel(label, poi.category);
      sprite.position.set(x, y, z);
      sprite.userData.category = poi.category;
      this.group.add(sprite);
      this.sprites.push(sprite);
    }
  }

  update(cameraPosition: THREE.Vector3): void {
    for (const sprite of this.sprites) {
      const dist = sprite.position.distanceTo(cameraPosition);
      const maxDist = VIEW_DISTANCE[sprite.userData.category as string] ?? 600;
      sprite.visible = dist < maxDist;
      if (sprite.visible) {
        const cat = sprite.userData.category as string;
        const factor = cat === 'housenumber' ? 0.02 : 0.04;
        const maxScale = cat === 'housenumber' ? 40 : 120;
        const scale = THREE.MathUtils.clamp(dist * factor, 2, maxScale);
        const aspect = (sprite.userData.aspect as number) ?? 5;
        sprite.scale.set(scale * aspect, scale, 1);
      }
    }
  }

  dispose(): void {
    for (const sprite of this.sprites) {
      (sprite.material as THREE.SpriteMaterial).map?.dispose();
      (sprite.material as THREE.SpriteMaterial).dispose();
    }
    this.group.removeFromParent();
  }
}

function labelHeight(category: string): number {
  if (category === 'peak' || category === 'volcano') return 25;
  if (category === 'town' || category === 'city') return 30;
  if (category === 'building') return 20;
  if (category === 'road_name') return 5;
  if (category === 'housenumber') return 8;
  return 15;
}

function createLabel(text: string, category: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const h = 256;
  const fontSize = h * 0.38;
  const ctx = canvas.getContext('2d')!;
  ctx.font = `bold ${fontSize}px system-ui, sans-serif`;
  const measured = ctx.measureText(text).width;
  const pad = fontSize * 0.5;
  canvas.width = Math.min(4096, Math.ceil(measured + pad * 2));
  canvas.height = h;
  // Reset font after resize
  ctx.font = `bold ${fontSize}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const isPlace = ['village', 'town', 'city', 'hamlet', 'suburb', 'neighbourhood', 'locality'].includes(category);
  const fill = isPlace ? 'rgba(255,255,255,0.95)' : 'rgba(255,248,220,0.95)';

  ctx.strokeStyle = 'rgba(0,0,0,0.7)';
  ctx.lineWidth = fontSize * 0.15;
  ctx.lineJoin = 'round';
  ctx.strokeText(text, canvas.width / 2, h / 2);
  ctx.fillStyle = fill;
  ctx.fillText(text, canvas.width / 2, h / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    sizeAttenuation: true,
  });
  const sprite = new THREE.Sprite(material);
  sprite.userData.aspect = canvas.width / canvas.height;
  sprite.renderOrder = 10;
  return sprite;
}
