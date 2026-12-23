import * as THREE from "three";

/** A ribbon with a coloured cross-section. Each station gives the two edges
 * in drawing order. Shared vertices keep the highlights attached during flex. */
export function profile(
  stations: [number, number, number, number][],
  stops: [number, number][]
): THREE.Mesh {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const palette = stops.map(([, hex]) => new THREE.Color(hex));
  const n = stops.length;
  for (const [x, y, endX, endY] of stations) {
    const base = positions.length / 3;
    stops.forEach(([t], i) => {
      positions.push(x + t * (endX - x), y + t * (endY - y), 0);
      colors.push(...palette[i].toArray());
      if (base && i) {
        const k = base + i;
        indices.push(k - n - 1, k - n, k, k, k - 1, k - n - 1);
      }
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide,
  }));
}
