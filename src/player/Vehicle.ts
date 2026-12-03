import * as THREE from 'three';
import type { PlayerState } from './movement.ts';

const BODY_COLOR = 0x3366aa;
const TRIM_COLOR = 0x222222;
const GLASS_COLOR = 0x88bbdd;
const WHEEL_COLOR = 0x1a1a1a;

export const DRIVE_SPEED = 18;
export const DRIVE_FAST_SPEED = 35;

export class Vehicle {
  readonly object = new THREE.Group();
  private readonly wheels: THREE.Mesh[] = [];
  private wheelSpin = 0;

  constructor() {
    const body = new THREE.MeshStandardMaterial({ color: BODY_COLOR, roughness: 0.4, metalness: 0.3 });
    const trim = new THREE.MeshStandardMaterial({ color: TRIM_COLOR, roughness: 0.8 });
    const glass = new THREE.MeshStandardMaterial({ color: GLASS_COLOR, roughness: 0.1, metalness: 0.5, transparent: true, opacity: 0.6 });
    const wheelMat = new THREE.MeshStandardMaterial({ color: WHEEL_COLOR, roughness: 0.9 });

    // Main body
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.6, 4.2), body);
    chassis.position.y = 0.5;
    chassis.castShadow = true;
    this.object.add(chassis);

    // Cabin
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.6, 2.0), body);
    cabin.position.set(0, 1.05, -0.2);
    cabin.castShadow = true;
    this.object.add(cabin);

    // Windshield
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.55, 0.05), glass);
    windshield.position.set(0, 1.05, 0.8);
    windshield.rotation.x = -0.25;
    this.object.add(windshield);

    // Rear window
    const rearWindow = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 0.05), glass);
    rearWindow.position.set(0, 1.05, -1.2);
    rearWindow.rotation.x = 0.2;
    this.object.add(rearWindow);

    // Bumpers
    const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.25, 0.3), trim);
    frontBumper.position.set(0, 0.32, 2.2);
    this.object.add(frontBumper);

    const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.25, 0.3), trim);
    rearBumper.position.set(0, 0.32, -2.2);
    this.object.add(rearBumper);

    // Headlights
    const lightMat = new THREE.MeshStandardMaterial({ color: 0xffffcc, emissive: 0xffffaa, emissiveIntensity: 0.5 });
    for (const side of [-0.65, 0.65]) {
      const light = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.15, 0.05), lightMat);
      light.position.set(side, 0.5, 2.12);
      this.object.add(light);
    }

    // Tail lights
    const tailMat = new THREE.MeshStandardMaterial({ color: 0xdd2222, emissive: 0xaa0000, emissiveIntensity: 0.3 });
    for (const side of [-0.65, 0.65]) {
      const light = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.15, 0.05), tailMat);
      light.position.set(side, 0.5, -2.12);
      this.object.add(light);
    }

    // Wheels
    const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.22, 12);
    wheelGeo.rotateZ(Math.PI / 2);
    const positions: [number, number, number][] = [
      [-0.95, 0.32, 1.3],
      [0.95, 0.32, 1.3],
      [-0.95, 0.32, -1.3],
      [0.95, 0.32, -1.3],
    ];
    for (const [wx, wy, wz] of positions) {
      const wheel = new THREE.Mesh(wheelGeo, wheelMat);
      wheel.position.set(wx, wy, wz);
      wheel.castShadow = true;
      this.object.add(wheel);
      this.wheels.push(wheel);
    }

    this.object.visible = false;
  }

  update(dt: number, state: PlayerState): void {
    this.object.position.set(state.x, state.y, state.z);
    this.object.rotation.y = state.heading;
    this.wheelSpin += state.speed * dt * 3;
    for (const wheel of this.wheels) {
      wheel.rotation.x = this.wheelSpin;
    }
  }

  dispose(): void {
    this.object.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    });
    this.object.removeFromParent();
  }
}
