/**
 * Review the actual bow meshes at both ends and across a full stroke.
 * Run with CHROMIUM_PATH set for system Chromium, or use Playwright's browser.
 *   node e2e/bow-harness.mjs [out.png] [violin|cello] [the angle it is seen at: 90 degrees, from its side]
 */
import { chromium } from "playwright";
import { createServer } from "vite";

const server = await createServer({ server: { host: "127.0.0.1" } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 650 } });
  await page.route("**/review.html", route => route.fulfill({
    contentType: "text/html", body: '<body style="margin:0"></body>',
  }));
  await page.goto(server.resolvedUrls.local[0] + "review.html");
  await page.evaluate(async ([instrument, degrees]) => {
    const THREE = await import("/node_modules/three/build/three.module.js");
    const { makeBow, setBowFlex } = await import("/src/scene/tools.ts");
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(1500, 650);
    document.body.append(renderer.domElement);
    const scene = new THREE.Scene();
    const seenAt = (degrees * Math.PI) / 180;
    const bow = makeBow(instrument, seenAt);
    bow.rotation.x = Math.PI / 2 - seenAt;
    bow.scale.z = instrument === "cello" ? 1 / 1.2 : 1 / 2.6; // as in the app, which makes the bow so much larger but not its layers further apart
    scene.add(bow);
    renderer.setClearColor(0xffffff);
    renderer.clear();
    renderer.setScissorTest(true);
    function draw(x, y, w, h, center, span, bg) {
      const half = span * h / w / 2;
      const camera = new THREE.OrthographicCamera(
        center - span / 2, center + span / 2, 0.05 + half, 0.05 - half, 0.1, 10
      );
      camera.position.z = 1;
      renderer.setClearColor(bg);
      renderer.setViewport(x, y, w, h);
      renderer.setScissor(x, y, w, h);
      renderer.render(scene, camera);
    }
    draw(0, 250, 500, 400, -1.595, 0.2, 0xeee7dd);
    // Leave a gutter between the two details so the cropped ends never meet.
    draw(516, 250, 984, 400, 1.325, 0.3936, 0xeee7dd);
    draw(0, 125, 1500, 125, -0.08, 3.36, 0xece8df);
    setBowFlex(bow, 1, -0.15, 1);
    draw(0, 0, 1500, 125, -0.08, 3.36, 0x0b0e14);
  }, [process.argv[3] ?? "violin", Number(process.argv[4] ?? 90)]);
  await page.screenshot({ path: process.argv[2] ?? "bow.png" });
} finally {
  await browser.close();
  await server.close();
}
