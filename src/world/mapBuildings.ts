import * as THREE from 'three';
import type { BuildingFootprint } from '../data/overpass.ts';
import type { TerrainWindow } from './terrainWindow.ts';
import { latLonToLocal } from './terrainWindow.ts';

const ROOF_COLOR = 0xd0ccc0;

interface AABB { minX: number; maxX: number; minZ: number; maxZ: number }

const FACADE_COLORS = [0xc8c0b4, 0xb8b0a4, 0xd0c8bc, 0xbab4a8, 0xc0baa0, 0xa8a498];

function facadeTexture(): THREE.CanvasTexture {
  const w = 128, h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Base wall color with slight variation
  ctx.fillStyle = '#c4beb0';
  ctx.fillRect(0, 0, w, h);

  // Floor lines
  const floorH = 32;
  ctx.strokeStyle = 'rgba(0,0,0,0.12)';
  ctx.lineWidth = 1;
  for (let y = floorH; y < h; y += floorH) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  // Windows: grid of dark rectangles
  const winW = 16, winH = 20, gapX = 10;
  const startX = 8;
  ctx.fillStyle = 'rgba(40,55,75,0.7)';
  for (let y = 4; y < h; y += floorH) {
    for (let x = startX; x + winW < w; x += winW + gapX) {
      ctx.fillRect(x, y, winW, winH);
      // Window glint
      ctx.fillStyle = 'rgba(140,170,200,0.25)';
      ctx.fillRect(x + 1, y + 1, winW * 0.4, winH * 0.3);
      ctx.fillStyle = 'rgba(40,55,75,0.7)';
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class MapBuildings {
  readonly group = new THREE.Group();
  private readonly boxes: AABB[] = [];

  constructor(
    footprints: BuildingFootprint[],
    w: TerrainWindow,
    heightAt: (x: number, z: number) => number,
  ) {
    const wallTex = facadeTexture();

    const wallPositions: number[] = [];
    const wallUvs: number[] = [];
    const wallIndices: number[] = [];
    let wallVerts = 0;
    const roofPositions: number[] = [];
    const roofIndices: number[] = [];
    let roofVerts = 0;

    for (const fp of footprints) {
      const pts: { x: number; z: number }[] = [];
      let groundY = Infinity;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const node of fp.outline) {
        const p = latLonToLocal(w, node.lat, node.lon);
        pts.push(p);
        groundY = Math.min(groundY, heightAt(p.x, p.z));
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
        minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
      }
      if (pts.length < 3 || !isFinite(groundY)) continue;

      this.boxes.push({ minX, maxX, minZ, maxZ });

      const baseY = groundY + fp.minHeight;
      const topY = groundY + fp.height;
      const wallH = topY - baseY;
      const floors = wallH / 3.5;

      let uAcc = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const segLen = Math.hypot(b.x - a.x, b.z - a.z);
        const uNext = uAcc + segLen / 8;

        const v = wallVerts;
        wallPositions.push(
          a.x, baseY, a.z,
          b.x, baseY, b.z,
          b.x, topY, b.z,
          a.x, topY, a.z,
        );
        wallUvs.push(
          uAcc, 0,
          uNext, 0,
          uNext, floors,
          uAcc, floors,
        );
        wallIndices.push(v, v + 1, v + 2, v, v + 2, v + 3);
        wallVerts += 4;
        uAcc = uNext;
      }

      // Roof
      let cx = 0, cz = 0;
      const n = pts.length - 1;
      for (let i = 0; i < n; i++) { cx += pts[i].x; cz += pts[i].z; }
      cx /= n; cz /= n;

      const cv = roofVerts;
      roofPositions.push(cx, topY, cz);
      roofVerts++;
      for (let i = 0; i < n; i++) {
        roofPositions.push(pts[i].x, topY, pts[i].z);
        roofVerts++;
      }
      for (let i = 0; i < n; i++) {
        roofIndices.push(cv, cv + 1 + i, cv + 1 + ((i + 1) % n));
      }
    }

    if (wallVerts > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(wallPositions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(wallUvs, 2));
      geo.setIndex(wallIndices);
      geo.computeVertexNormals();
      const color = new THREE.Color(FACADE_COLORS[Math.floor(Math.random() * FACADE_COLORS.length)]);
      this.group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
        map: wallTex,
        color,
        roughness: 0.85,
        metalness: 0.05,
        side: THREE.DoubleSide,
      })));
    }

    if (roofVerts > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(roofPositions, 3));
      geo.setIndex(roofIndices);
      geo.computeVertexNormals();
      this.group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
        color: ROOF_COLOR,
        roughness: 0.8,
        metalness: 0,
        side: THREE.DoubleSide,
      })));
    }

    console.log(`MapBuildings: ${footprints.length} footprints, ${wallVerts + roofVerts} vertices`);
  }

  pushOut(x: number, z: number, radius: number): { x: number; z: number } {
    for (const b of this.boxes) {
      const pad = radius;
      if (x < b.minX - pad || x > b.maxX + pad || z < b.minZ - pad || z > b.maxZ + pad) continue;
      const dLeft = x - (b.minX - pad);
      const dRight = (b.maxX + pad) - x;
      const dTop = z - (b.minZ - pad);
      const dBottom = (b.maxZ + pad) - z;
      const minD = Math.min(dLeft, dRight, dTop, dBottom);
      if (minD === dLeft) x = b.minX - pad;
      else if (minD === dRight) x = b.maxX + pad;
      else if (minD === dTop) z = b.minZ - pad;
      else z = b.maxZ + pad;
    }
    return { x, z };
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mat = obj.material as THREE.MeshStandardMaterial;
        mat.map?.dispose();
        mat.dispose();
      }
    });
    this.group.removeFromParent();
  }
}
