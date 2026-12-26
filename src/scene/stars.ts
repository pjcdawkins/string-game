/**
 * A starry night behind the instrument, for a piece with `season: christmas` in its
 * score. Only on the dark theme: a light page has no night. They fill the view whatever its shape.
 */
import * as THREE from "three";

const COUNT = 130;
const FADE_S = 1.5;

/** Always the same sky: x and y across the view (-1..1), diameter in CSS px, and phase. */
function sky(): Float32Array {
  let seed = 7;
  const next = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Float32Array.from({ length: 4 * COUNT }, (_, i) => [2 * next() - 1, 2 * next() - 1, 2 + 6 * next() ** 2, 2 * Math.PI * next()][i % 4]);
}

export class Stars {
  readonly points: THREE.Points;
  private uniforms = { level: { value: 0 }, time: { value: 0 }, ratio: { value: 1 } };
  private still = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");

  constructor(pixelRatio: number) {
    this.uniforms.ratio.value = pixelRatio;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * COUNT), 3)); // three.js counts these
    geometry.setAttribute("star", new THREE.BufferAttribute(sky(), 4));
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute vec4 star;
        uniform float time, ratio;
        varying float glow;
        void main() {
          gl_Position = vec4(star.xy, 0.9999, 1.0); // as far off as can be
          gl_PointSize = star.z * ratio;
          glow = 0.55 + 0.3 * sin(star.w + time * (0.5 + 0.1 * star.w));
        }`,
      fragmentShader: `
        uniform float level;
        varying float glow;
        void main() {
          float r = 2.0 * length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(1.0, 0.98, 0.93, level * glow * (1.0 - smoothstep(0.35, 1.0, r)));
        }`,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = -1; // before anything else see-through
    this.points.visible = false;
  }

  /** Call every frame: fade in or out, and twinkle. */
  update(shown: boolean, dt: number): void {
    const { level, time } = this.uniforms;
    level.value = Math.min(1, Math.max(0, level.value + (shown ? dt : -dt) / FADE_S));
    if (!this.still?.matches) time.value += dt;
    this.points.visible = level.value > 0;
  }
}
