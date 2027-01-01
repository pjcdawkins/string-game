import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { BRIDGE_SHAPES, bridgeContours, bridgeHeight, buildBridgeMesh } from "../src/scene/bridgeShape";
import { laneX } from "../src/scene/lanes";
import { Relief } from "../src/scene/relief";

const drop = (x: number): number => -0.996 * x * x;
/** Half the width in mm at heights in mm. */
const reach = (name: "violin" | "cello", from: number, to: number): number => {
  const { across, up } = BRIDGE_SHAPES[name];
  return Math.max(...bridgeContours(name, drop).outline.filter((p) => p.y / up >= from && p.y / up <= to).map((p) => p.x / across));
};

describe("the bridges", () => {
  it("are as wide as real ones: the violin's widest at the top, the cello's at the feet", () => {
    expect(2 * reach("violin", 0, 3)).toBeCloseTo(41, 0);
    expect(2 * reach("violin", 20, 33)).toBeCloseTo(47, 0);
    expect(2 * reach("cello", 0, 6)).toBeCloseTo(94, 0);
    expect(2 * reach("cello", 60, 92)).toBeLessThan(70);
  });

  it("have room on the crown for every string, and their peak in the strings' plane", () => {
    for (const name of ["violin", "cello"] as const) {
      const { crown, across } = BRIDGE_SHAPES[name];
      expect(crown * across).toBeGreaterThan(laneX(3, 1) + 0.02);
      expect(Math.max(...bridgeContours(name, drop).outline.map((p) => p.y))).toBeCloseTo(bridgeHeight(name), 9);
    }
  });

  it("are solid, and no thicker than at the feet", () => {
    for (const name of ["violin", "cello"] as const) {
      const { geometry } = buildBridgeMesh(bridgeContours(name, drop));
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!;
      expect(max.z).toBe(0);
      expect(min.z).toBeCloseTo(-BRIDGE_SHAPES[name].thick.feet * BRIDGE_SHAPES[name].up, 6);
    }
  });
});

describe("the arch of the top", () => {
  it("is level with the edge there, highest in the middle, and the same on both sides", () => {
    const oval = Array.from({ length: 60 }, (_, i) => new THREE.Vector2(Math.cos(i / 60 * 2 * Math.PI), 2 * Math.sin(i / 60 * 2 * Math.PI)));
    const relief = new Relief(oval, new THREE.Box3(new THREE.Vector3(-1, -2, 0), new THREE.Vector3(1, 2, 0)), 0.17);
    expect(relief.at(0, 0)).toBeGreaterThan(0.12);
    expect(relief.at(0, 0)).toBeLessThanOrEqual(0.17);
    expect(relief.at(0.99, 0)).toBeLessThan(0.02);
    expect(relief.at(0.5, 0.3)).toBeCloseTo(relief.at(-0.5, 0.3), 2);
  });
});
