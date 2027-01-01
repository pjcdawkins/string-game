import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { BOW_LENGTH, makeBow, setBowFlex } from "../src/scene/tools";

const MM = { violin: 740 / BOW_LENGTH, cello: 716 / BOW_LENGTH };

/** The lower and upper edge of a bow's stick at `x`, in mm from the middle of the hair. */
function stickAt(bow: THREE.Group, x: number, mm = MM.cello): [number, number] {
  const ray = new THREE.Raycaster();
  const hits: number[] = [];
  bow.updateMatrixWorld(true);
  for (let y = 1; y < 50; y += 0.1) {
    ray.set(new THREE.Vector3(x, y / mm, 1), new THREE.Vector3(0, 0, -1));
    if (ray.intersectObject(bow).some(({ point }) => Math.abs(point.z - 0.02) < 1e-6)) hits.push(y);
  }
  return [hits[0], hits[hits.length - 1]];
}

describe("the bows as drawn", () => {
  it("give the violin the stick of a real one, and as thick where it is seen at an angle", () => {
    for (const angle of [Math.PI / 2, Math.PI / 4]) {
      const bow = makeBow("violin", angle);
      const looks = (x: number): number => {
        const [low, high] = stickAt(bow, x, MM.violin);
        return (high - low) * Math.sin(angle);
      };
      expect(Math.abs(looks(-1.5) - 5.5)).toBeLessThan(0.3);
      expect(Math.abs(looks(1.3) - 8.1)).toBeLessThan(0.3);
    }
  });

  it("give the cello the stick of a real one", () => {
    const bow = makeBow("cello");
    const thickness = (x: number): number => stickAt(bow, x)[1] - stickAt(bow, x)[0];
    expect(thickness(-1.5)).toBeCloseTo(6.8, 0);
    expect(thickness(1.3)).toBeCloseTo(10.3, 0);
  });

  it("keep the cello's stick well off the hair at full pressure", () => {
    const bow = makeBow("cello");
    const rest = stickAt(bow, -0.15)[0];
    setBowFlex(bow, 1, -0.15, 1);
    for (const { geometry } of bow.children as THREE.Mesh[]) geometry.computeBoundingSphere();
    const pressed = stickAt(bow, -0.15)[0];
    expect(rest).toBeGreaterThan(11);
    expect(pressed).toBeLessThan(rest - 3);
    expect(pressed).toBeGreaterThan(6);
  });
});
