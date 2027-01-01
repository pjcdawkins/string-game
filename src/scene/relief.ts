/**
 * The arch of the top, and the light on it. The plate is drawn flat, at the height of its edge: seen from one place,
 * what an arch of 15 mm does to the picture is the light and shade on it, where the f-holes and the
 * bridge's feet are, and where shadows fall, and those are worked out here from its real height.
 */
import * as THREE from "three";

/** Towards the light: from the upper left, over the player's shoulder. */
const LIGHT = new THREE.Vector3(-0.3, 0.26, 1).normalize();

export class Relief {
  private readonly cols = 60;
  private readonly rows = 100;
  private readonly up: Float32Array; // 0 at the edge to 1 on the ridge
  private readonly cell: THREE.Vector2;

  /** `pts` is the edge, within `bounds`; `height` is of the arch, in the same units. */
  constructor(pts: THREE.Vector2[], private readonly bounds: THREE.Box3, private readonly height: number) {
    const { cols, rows } = this;
    this.cell = new THREE.Vector2((bounds.max.x - bounds.min.x) / (cols - 1), (bounds.max.y - bounds.min.y) / (rows - 1));
    const inside = new Uint8Array(cols * rows);
    for (let j = 1; j < rows - 1; j++) {
      // where the edge crosses this row
      const y = bounds.min.y + j * this.cell.y;
      const xs: number[] = [];
      pts.forEach((a, i) => {
        const b = pts[(i + 1) % pts.length];
        if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
      });
      xs.sort((a, b) => a - b);
      for (let i = 1; i < cols - 1; i++) {
        const x = bounds.min.x + i * this.cell.x;
        inside[j * cols + i] = xs.filter((at) => at < x).length % 2;
      }
    }
    // A soap film blown up on the outline has the right ridges and hollows, corners included. Relaxed from
    // the same on the left and right, as it is symmetrical.
    const film = new Float32Array(cols * rows);
    const wx = 1 / this.cell.x ** 2, wy = 1 / this.cell.y ** 2, all = 2 * (wx + wy);
    for (let n = 0; n < 170; n++) {
      for (let j = 1; j < rows - 1; j++) {
        for (let i = 1, k = j * cols + 1; i < cols - 1; i++, k++) {
          if (!inside[k]) continue;
          const to = (wx * (film[k - 1] + film[k + 1]) + wy * (film[k - cols] + film[k + cols]) + 1) / all;
          film[k] += 1.9 * (to - film[k]);
        }
      }
    }
    // A real arch is nearly level along the middle, and hollow just inside the edge.
    const waist = film[Math.round(rows * 0.54) * cols + (cols >> 1)];
    this.up = film.map((f) => {
      const t = 1 - Math.exp((-2.1 * f) / waist);
      return t * t * (3 - 2 * t);
    });
  }

  /** How far the top is over its edge at a place, in world units. */
  at(x: number, y: number): number {
    const { cols, rows, bounds, cell, up } = this;
    const i = Math.min(cols - 2, Math.max(0, (x - bounds.min.x) / cell.x));
    const j = Math.min(rows - 2, Math.max(0, (y - bounds.min.y) / cell.y));
    const a = Math.floor(i), b = Math.floor(j), k = b * cols + a, u = i - a, v = j - b;
    return this.height * ((1 - v) * ((1 - u) * up[k] + u * up[k + 1]) + v * ((1 - u) * up[k + cols] + u * up[k + cols + 1]));
  }

  /** Light and shade to lay over the varnish, one pixel to a cell, from the top down. */
  shade(strength: number): HTMLCanvasElement {
    const { cols, rows, cell, up, height } = this;
    const canvas = document.createElement("canvas");
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext("2d")!;
    const image = ctx.createImageData(cols, rows);
    const n = new THREE.Vector3();
    const eye = new THREE.Vector3(0, -Math.sin(Math.PI / 12), Math.cos(Math.PI / 12));
    const half = eye.add(LIGHT).normalize();
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = (rows - 1 - j) * cols + i;
        const x0 = up[k - 1] ?? 0, x1 = up[k + 1] ?? 0, y0 = up[k - cols] ?? 0, y1 = up[k + cols] ?? 0;
        n.set((-height * (x1 - x0)) / (2 * cell.x), (-height * (y1 - y0)) / (2 * cell.y), 1).normalize();
        const light = n.dot(LIGHT) - LIGHT.z; // 0 where it is level
        const gloss = Math.max(0, n.dot(half)) ** 90;
        const shine = Math.max(0, light) * 1.1 + gloss * 0.3;
        const dark = Math.max(0, -light) * 1.15;
        const p = 4 * (j * cols + i);
        const bright = shine > dark;
        image.data.set(bright ? [255, 196, 92] : [52, 10, 2], p);
        image.data[p + 3] = 255 * Math.min(0.85, strength * Math.abs(shine - dark));
      }
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  }
}

/** Where on the plane z = `level` a shadow is seen, of something at (x, y, z) falling on a surface at `onto`. */
export function shadowOn(level: number, onto: number, eye: THREE.Vector3): (x: number, y: number, z: number) => THREE.Vector2 {
  return (x, y, z) => {
    const down = (z - onto) / LIGHT.z;
    const sx = x - LIGHT.x * down, sy = y - LIGHT.y * down;
    const k = (eye.z - level) / (eye.z - onto); // on along the line of sight
    return new THREE.Vector2(eye.x + (sx - eye.x) * k, eye.y + (sy - eye.y) * k);
  };
}

/** The sides between the plates, seen under the edge wherever it faces the viewer: a wall down from `loop`, curving in by
 * `hollow` halfway down. Real ones are straight, but drawn so their corners look cut from card. */
export function buildRibs(loop: THREE.Vector2[], top: number, depth: number, lit: number, dark: number, hollow = 0): THREE.Mesh {
  const positions: number[] = [];
  const colors: number[] = [];
  const light = new THREE.Color(lit), shade = new THREE.Color(dark), c = new THREE.Color();
  // the shadow of the overhanging edge, then the side, darker again towards the back
  const levels = Array.from({ length: 13 }, (_, k): [number, number] => {
    const down = k / 12;
    return [down, 0.95 * (1 - THREE.MathUtils.smoothstep(down, 0, 0.32)) + 0.08 + 0.6 * THREE.MathUtils.smoothstep(down, 0.55, 1)];
  });
  const way = THREE.ShapeUtils.isClockWise(loop) ? 1 : -1;
  const normals = loop.map((_, i) => {
    const a = loop[(i + loop.length - 1) % loop.length], b = loop[(i + 1) % loop.length];
    const length = a.distanceTo(b) || 1;
    return new THREE.Vector2((-way * (b.y - a.y)) / length, (way * (b.x - a.x)) / length);
  });
  const put = (i: number, [down, dim]: [number, number]): void => {
    const p = loop[i], n = normals[i];
    const facing = 0.5 + 0.5 * (n.x * LIGHT.x - 0.25 * n.y); // by the light of the room, as the lamp is behind
    c.copy(light).lerp(shade, Math.min(1, dim + 0.55 * (1 - facing)));
    const inward = hollow * Math.sin(Math.PI * down) ** 0.8;
    positions.push(p.x - n.x * inward, p.y - n.y * inward, top - depth * down);
    colors.push(c.r, c.g, c.b);
  };
  for (let i = 0; i < loop.length; i++) {
    const j = (i + 1) % loop.length;
    if (normals[i].y > 0.1 && normals[j].y > 0.1) continue; // it faces away
    for (let k = 1; k < levels.length; k++) {
      put(i, levels[k - 1]); put(j, levels[k - 1]); put(j, levels[k]);
      put(i, levels[k - 1]); put(j, levels[k]); put(i, levels[k]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
}
