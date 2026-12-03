import * as THREE from 'three';
import { TilesRenderer } from '3d-tiles-renderer/three';
import { CesiumIonAuthPlugin, ReorientationPlugin } from '3d-tiles-renderer/three/plugins';
import { CESIUM_ION_TOKEN, CESIUM_OSM_BUILDINGS_ID } from '../config.ts';

const FACADE_COLORS = [
  0xc8c0b4, 0xb8b0a4, 0xd0c8bc, 0xbab4a8, 0xc0baa0, 0xa8a498,
  0xccc4b0, 0xb0a89c, 0xc4bcb0, 0xd4ccc0,
];

function hashColor(x: number, z: number): number {
  const h = Math.abs(Math.floor(x * 7 + z * 13)) % FACADE_COLORS.length;
  return FACADE_COLORS[h];
}

export class Buildings {
  readonly group = new THREE.Group();
  private readonly tiles: TilesRenderer;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly webGLRenderer: THREE.WebGLRenderer;
  private heightAt: ((x: number, z: number) => number) | null = null;
  private aligned = false;
  private disposed = false;
  failed = false;
  private _onFailed: (() => void) | null = null;

  constructor(lat: number, lon: number, camera: THREE.PerspectiveCamera, webGLRenderer: THREE.WebGLRenderer) {
    this.camera = camera;
    this.webGLRenderer = webGLRenderer;

    const tiles = new TilesRenderer();
    tiles.registerPlugin(new CesiumIonAuthPlugin({ apiToken: CESIUM_ION_TOKEN, assetId: String(CESIUM_OSM_BUILDINGS_ID) }));
    tiles.registerPlugin(
      new ReorientationPlugin({
        lat: (lat * Math.PI) / 180,
        lon: (lon * Math.PI) / 180,
        height: 0,
        recenter: true,
      }),
    );

    tiles.setCamera(camera);
    tiles.setResolutionFromRenderer(camera, webGLRenderer);

    tiles.addEventListener('load-tileset', () => {
      console.log('Buildings: tileset JSON loaded');
    });

    // Style each building tile as it streams in
    tiles.addEventListener('load-model', (event: { scene: THREE.Object3D }) => {
      if (this.disposed) return;
      let meshCount = 0;
      event.scene.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        meshCount++;
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mat = obj.material as THREE.MeshStandardMaterial;
        if (mat.isMeshStandardMaterial) {
          const p = new THREE.Vector3();
          obj.getWorldPosition(p);
          mat.color.set(hashColor(p.x, p.z));
          mat.roughness = 0.85;
          mat.metalness = 0.05;
        }
      });
      console.log(`Buildings: model loaded with ${meshCount} meshes`);
    });

    tiles.addEventListener('load-error', (event: { tile: unknown; error: unknown }) => {
      console.error('Buildings: tile load error', event.error);
      if (!this.failed) {
        this.failed = true;
        this._onFailed?.();
      }
    });

    this.group.add(tiles.group);
    this.tiles = tiles;
  }

  setHeightAt(fn: (x: number, z: number) => number): void {
    this.heightAt = fn;
  }

  onFailed(cb: () => void): void {
    this._onFailed = cb;
    if (this.failed) cb();
  }

  update(): void {
    if (this.disposed) return;
    this.tiles.setResolutionFromRenderer(this.camera, this.webGLRenderer);
    this.tiles.update();
    if (!this.aligned) this.tryAlign();
  }

  dispose(): void {
    this.disposed = true;
    this.tiles.dispose();
    this.group.removeFromParent();
  }

  private tryAlign(): void {
    if (this.aligned || !this.heightAt) return;
    const samples: { buildingY: number; terrainY: number }[] = [];
    const heightAt = this.heightAt;
    this.tiles.forEachLoadedModel((scene: THREE.Object3D) => {
      scene.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || samples.length >= 20) return;
        const box = new THREE.Box3().setFromObject(obj);
        if (!isFinite(box.min.y)) return;
        const cx = (box.min.x + box.max.x) / 2;
        const cz = (box.min.z + box.max.z) / 2;
        if (Math.abs(cx) > 2000 || Math.abs(cz) > 2000) return;
        samples.push({ buildingY: box.min.y, terrainY: heightAt(cx, cz) });
      });
    });
    if (samples.length < 3) return;
    const offsets = samples.map((s) => s.terrainY - s.buildingY).sort((a, b) => a - b);
    const median = offsets[Math.floor(offsets.length / 2)];
    this.group.position.y = median;
    this.aligned = true;
    console.log(`Buildings: aligned with offset ${median.toFixed(1)}m (${samples.length} samples)`);
  }
}

export function buildingsAvailable(): boolean {
  return CESIUM_ION_TOKEN !== '';
}
