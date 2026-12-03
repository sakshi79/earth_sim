import * as THREE from 'three';
import type { AreaFeature } from '../data/overpass.ts';
import type { TerrainWindow } from './terrainWindow.ts';
import { latLonToLocal } from './terrainWindow.ts';

const AREA_COLORS: Record<string, number> = {
  water: 0x4a90d9,
  forest: 0x2d6a2d,
  grass: 0x7ec850,
  park: 0x5cb85c,
  farmland: 0xc8d87a,
  sand: 0xe8d8a0,
  wetland: 0x6a9a7a,
  scrub: 0x8aaa5a,
  rock: 0x9a9a90,
  ice: 0xd8e8f0,
  residential: 0xd4c8b8,
  commercial: 0xc0b0c8,
  industrial: 0xb8aab0,
  school: 0xd4b8a8,
  hospital: 0xd4a0a0,
  cemetery: 0x8a9a7a,
  aeroway: 0x9898a8,
  parking: 0xa0a0b0,
};

const AREA_OPACITY: Record<string, number> = {
  water: 0.7,
  residential: 0.25,
  commercial: 0.3,
  industrial: 0.3,
  aeroway: 0.6,
  parking: 0.5,
};

export class GroundOverlays {
  readonly group = new THREE.Group();

  constructor(
    features: AreaFeature[],
    w: TerrainWindow,
    heightAt: (x: number, z: number) => number,
  ) {
    const batches = new Map<string, { positions: number[]; indices: number[]; vertCount: number }>();

    for (const feature of features) {
      const pts: { x: number; z: number }[] = [];
      for (const node of feature.outline) {
        pts.push(latLonToLocal(w, node.lat, node.lon));
      }
      const n = pts.length - 1;
      if (n < 3) continue;

      let batch = batches.get(feature.kind);
      if (!batch) {
        batch = { positions: [], indices: [], vertCount: 0 };
        batches.set(feature.kind, batch);
      }

      // Fan triangulation from centroid
      let cx = 0, cz = 0;
      for (let i = 0; i < n; i++) { cx += pts[i].x; cz += pts[i].z; }
      cx /= n; cz /= n;
      const cy = heightAt(cx, cz) + 0.03;

      const cv = batch.vertCount;
      batch.positions.push(cx, cy, cz);
      batch.vertCount++;
      for (let i = 0; i < n; i++) {
        const y = heightAt(pts[i].x, pts[i].z) + 0.03;
        batch.positions.push(pts[i].x, y, pts[i].z);
        batch.vertCount++;
      }
      for (let i = 0; i < n; i++) {
        batch.indices.push(cv, cv + 1 + i, cv + 1 + ((i + 1) % n));
      }
    }

    for (const [kind, batch] of batches) {
      if (batch.vertCount === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(batch.positions, 3));
      geo.setIndex(batch.indices);
      geo.computeVertexNormals();
      const color = AREA_COLORS[kind] ?? 0x88aa66;
      const opacity = AREA_OPACITY[kind] ?? 0.5;
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
        color,
        roughness: 1,
        metalness: 0,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        depthWrite: false,
      }));
      mesh.renderOrder = 1;
      this.group.add(mesh);
    }

    console.log(`GroundOverlays: ${features.length} areas in ${batches.size} kinds`);
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    });
    this.group.removeFromParent();
  }
}
