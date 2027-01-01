import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { BOW_LENGTH, hairOnString, makeBow, rollBow, setBowFlex, stickLean } from "../src/scene/tools";

const MM = { violin: 740 / BOW_LENGTH, cello: 716 / BOW_LENGTH };

/** The lower and upper edge of a bow's stick at `x`, in mm from the middle of the hair, as seen at this angle to its plane. */
function stickAt(bow: THREE.Group, x: number, mm = MM.cello, seenAt = Math.PI / 2): [number, number] {
  bow.rotation.x = Math.PI / 2 - seenAt;
  const round = new Set((bow.userData.flex as { strips: { mesh: THREE.Object3D }[] }).strips.map(({ mesh }) => mesh));
  const ray = new THREE.Raycaster();
  const hits: number[] = [];
  bow.updateMatrixWorld(true);
  for (let y = 1; y < 50; y += 0.1) {
    ray.set(new THREE.Vector3(x, y / mm, 1), new THREE.Vector3(0, 0, -1));
    if (ray.intersectObject(bow).some(({ object }) => round.has(object))) hits.push(y);
  }
  return [hits[0], hits[hits.length - 1]];
}

describe("the bows as drawn", () => {
  it("give the violin the stick of a real one, and as thick where it is seen at an angle", () => {
    for (const angle of [Math.PI / 2, Math.PI / 4]) {
      const bow = makeBow("violin", angle);
      const looks = (x: number): number => {
        const [low, high] = stickAt(bow, x, MM.violin, angle);
        return high - low;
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

  it("are as thick however far the stick leans", () => {
    for (const share of [1, 0.8, 0.3]) {
      const bow = makeBow("violin", Math.PI / 4, Math.PI / 12);
      rollBow(bow, share, 1);
      setBowFlex(bow, 0, 0, 1);
      for (const { geometry } of bow.children as THREE.Mesh[]) geometry.computeBoundingSphere();
      const [low, high] = stickAt(bow, -1, MM.violin, Math.PI / 12 + stickLean("violin", share));
      expect(Math.abs(high - low - 5.9)).toBeLessThan(0.3);
    }
  });
});

/** The ribbon where it meets the string at `x`, each strand in mm: `along` the string from the one at the fingerboard's edge, and `up` from it. */
function ribbonAt(bow: THREE.Group, x: number, mm: number): { along: number; up: number }[] {
  const { hair } = bow.userData.flex as { hair: { mesh: THREE.Mesh; lean: number } };
  const { position } = hair.mesh.geometry.attributes;
  const on = hairOnString(bow);
  const strands = [];
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(position.getX(i) - x) > 1e-6) continue;
    const [y, z] = [position.getY(i), position.getZ(i)];
    strands.push({ along: (y * Math.sin(on.lean) - z * Math.cos(on.lean) - on.along) * mm, up: (y * Math.cos(on.lean) + z * Math.sin(on.lean) - on.up) * mm });
  }
  return strands.slice(0, -2); // but for the near edge
}

describe("the hair as drawn", () => {
  const cases = (["violin", "cello"] as const).flatMap((name) => [1, 0.8, 0.5, 0.1].flatMap((share) => [0.1, 1].map((pressure) => ({ name, share, pressure }))));
  const WIDTH = { violin: 8, cello: 10 };

  it.each(cases)("$name: $share of it touches, level and with its middle on the contact line, at pressure $pressure", ({ name, share, pressure }) => {
    const bow = makeBow(name, Math.PI / 4, Math.PI / 12);
    rollBow(bow, share, 1);
    setBowFlex(bow, pressure, 0.3, 1);
    const ribbon = ribbonAt(bow, 0.3, MM[name]);
    const lowest = Math.min(...ribbon.map(({ up }) => up));
    const touches = ribbon.filter(({ up }) => up < lowest + 0.01);
    expect(lowest).toBeGreaterThan(-0.01);
    expect(lowest).toBeLessThan(1.1); // as thick as the ribbon at most
    expect(touches.length / ribbon.length).toBeGreaterThan(share - 0.12);
    expect(touches.length / ribbon.length).toBeLessThan(share + 0.12);
    // the contact line halves what touches, along the string
    const half = (share * WIDTH[name] * Math.cos(stickLean(name, share))) / 2;
    expect(Math.abs(Math.max(...ribbon.map(({ along }) => along)) - half)).toBeLessThan(1);
  });

  it.each(["violin", "cello"] as const)("never touches the stick of the %s, however hard it is pressed", (name) => {
    let least = Infinity;
    for (const share of [1, 0.92, 0.8, 0.57, 0.3, 0.1]) for (const pressure of [0.1, 0.5, 1]) for (const contact of [-1.4, -1, -0.5, -0.163, 0.3, 0.8, 1.1]) {
      const bow = makeBow(name, Math.PI / 4, Math.PI / 12);
      rollBow(bow, share, 1);
      setBowFlex(bow, pressure, contact, 1);
      const { hair, strips } = bow.userData.flex as { hair: { mesh: THREE.Mesh }; strips: { mesh: THREE.Mesh }[] };
      const ribbon = hair.mesh.geometry.attributes.position;
      const n = ribbon.count / 3; // at the head, at the string and at the frog
      const highest = [0, 1, 2].map((k) => Math.max(...Array.from({ length: n }, (_, i) => ribbon.getY(k * n + i))));
      const [tip, string, frog] = [0, 1, 2].map((k) => ribbon.getX(k * n));
      const stick = strips[0].mesh.geometry.attributes.position;
      for (let i = 0; i < stick.count; i++) {
        const x = stick.getX(i);
        if (x < -1.5) continue; // the head, where it is fixed
        const hairY = x < string ? THREE.MathUtils.mapLinear(x, tip, string, highest[0], highest[1]) : THREE.MathUtils.mapLinear(x, string, frog, highest[1], highest[2]);
        least = Math.min(least, (stick.getY(i) - hairY) * MM[name]);
      }
    }
    expect(least).toBeGreaterThan(0.2);
  });

  it("says how far it is seen to reach towards the bridge", () => {
    const bow = makeBow("violin", Math.PI / 4, Math.PI / 12);
    const reach = (share: number): number => {
      rollBow(bow, share, 1);
      setBowFlex(bow, 0.5, 0.3, 1);
      return hairOnString(bow).reach * MM.violin;
    };
    expect(reach(1)).toBeGreaterThan(4); // half of it
    expect(reach(1)).toBeLessThan(5);
    expect(reach(0.3)).toBeGreaterThan(2);
    expect(reach(0.3)).toBeLessThan(5);
  });

  it("leans the stick over more, the less of the hair is on the string", () => {
    for (const name of ["violin", "cello"] as const) {
      const leans = Array.from({ length: 11 }, (_, i) => stickLean(name, i / 10));
      for (let i = 1; i < leans.length; i++) expect(leans[i]).toBeLessThan(leans[i - 1]);
    }
  });

  it("rolls over smoothly when the amount jumps", () => {
    const bow = makeBow("violin", Math.PI / 4, Math.PI / 12);
    rollBow(bow, 1, 1);
    let before = hairOnString(bow).lean;
    for (let i = 0; i < 20; i++) {
      rollBow(bow, 0.3, 1 / 30);
      const { lean } = hairOnString(bow);
      expect(lean).toBeGreaterThanOrEqual(before);
      before = lean;
    }
    expect(before).toBeCloseTo(stickLean("violin", 0.3), 2);
  });
});
