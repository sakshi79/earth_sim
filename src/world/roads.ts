import * as THREE from 'three';
import type { OverpassRoad } from '../data/overpass.ts';
import type { TerrainWindow } from './terrainWindow.ts';
import { latLonToLocal } from './terrainWindow.ts';

const ROAD_COLORS: Record<string, number> = {
  motorway: 0xf0a830,
  trunk: 0xf0a830,
  primary: 0x404040,
  secondary: 0x505050,
  tertiary: 0x585858,
  residential: 0x606060,
  service: 0x686868,
  track: 0x8a7a60,
  path: 0x9a8a6a,
  footway: 0x9a8a6a,
  cycleway: 0x4466aa,
  waterway_river: 0x3a7abd,
  waterway_canal: 0x4a8acd,
  waterway_stream: 0x5a9add,
};

const ROAD_WIDTH: Record<string, number> = {
  motorway: 16,
  trunk: 14,
  primary: 12,
  secondary: 10,
  tertiary: 8,
  residential: 7,
  service: 5,
  track: 3,
  path: 2.5,
  footway: 2.5,
  cycleway: 3,
  waterway_river: 14,
  waterway_canal: 8,
  waterway_stream: 4,
};

/** Roads and paths drawn as flat ribbons on the terrain. */
export class Roads {
  readonly group = new THREE.Group();

  constructor(
    roads: OverpassRoad[],
    w: TerrainWindow,
    heightAt: (x: number, z: number) => number,
  ) {
    const batches = new Map<string, { positions: number[]; indices: number[]; vertCount: number }>();

    for (const road of roads) {
      if (road.geometry.length < 2) continue;
      const type = normalizeType(road.highway);
      const halfW = (ROAD_WIDTH[type] ?? 2.5) / 2;

      let batch = batches.get(type);
      if (!batch) {
        batch = { positions: [], indices: [], vertCount: 0 };
        batches.set(type, batch);
      }

      const points: THREE.Vector3[] = [];
      for (const node of road.geometry) {
        const { x, z } = latLonToLocal(w, node.lat, node.lon);
        const y = heightAt(x, z) + 0.05;
        points.push(new THREE.Vector3(x, y, z));
      }

      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i];
        const b = points[i + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        const nx = (-dz / len) * halfW;
        const nz = (dx / len) * halfW;

        const v = batch.vertCount;
        batch.positions.push(
          a.x - nx, a.y, a.z - nz,
          a.x + nx, a.y, a.z + nz,
          b.x - nx, b.y, b.z - nz,
          b.x + nx, b.y, b.z + nz,
        );
        batch.indices.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
        batch.vertCount += 4;
      }
    }

    let totalVerts = 0;
    for (const [type, batch] of batches) {
      if (batch.vertCount === 0) continue;
      totalVerts += batch.vertCount;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(batch.positions, 3));
      geometry.setIndex(batch.indices);
      geometry.computeVertexNormals();
      const color = new THREE.Color(ROAD_COLORS[type] ?? 0xbbbbbb);
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: 0.5,
          roughness: 0.85,
          metalness: 0,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
          side: THREE.DoubleSide,
        }),
      );
      mesh.receiveShadow = true;
      mesh.renderOrder = 2;
      this.group.add(mesh);
    }
    console.log(`Roads: ${totalVerts} vertices in ${batches.size} batches, ${this.group.children.length} meshes`);
    if (this.group.children.length > 0) {
      const box = new THREE.Box3().setFromObject(this.group);
      console.log('Roads bounding box:', box.min.toArray(), 'to', box.max.toArray());
    }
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

function normalizeType(highway: string): string {
  if (highway.endsWith('_link')) return highway.slice(0, -5);
  if (highway === 'unclassified' || highway === 'living_street') return 'residential';
  if (highway === 'bridleway' || highway === 'steps') return 'path';
  return highway;
}
