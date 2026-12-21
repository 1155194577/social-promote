import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { aspectRatios, maxVideoBytes, type AspectRatio, type AssetKind, type LightingPreset, type VideoType } from "../shared/studio";
import { liftTextureShadows } from "./studio-delight";
import { kelvinToRgb, lighting, lightNames, palettes, type Camera, type Pedestal, type Rig, type Sample } from "./studio-presets";

export type StudioSettings = {
  aspect: AspectRatio; camera: Camera; pedestal: Pedestal; background: string; accent: string;
  rotate: boolean; speed: number; preset: LightingPreset; rig: Rig;
};
export const initialStudioSettings: StudioSettings = {
  aspect: "16:9", camera: "orbit", pedestal: "matte-disc", ...palettes.lavender,
  rotate: true, speed: 24, preset: "apple-softbox", rig: lighting["apple-softbox"].rig,
};
const radians = (degrees: number) => degrees * Math.PI / 180;
const pbr = (color: THREE.ColorRepresentation, metalness = .5, roughness = .32, clearcoat = .24) =>
  new THREE.MeshPhysicalMaterial({ color, metalness, roughness, clearcoat });
const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);
const cylinder = (r: number, y: number) => new THREE.CylinderGeometry(r, r, y, 64);
const ball = (r: number) => new THREE.SphereGeometry(r, 36, 24);
const torus = (r: number, tube: number) => new THREE.TorusGeometry(r, tube, 18, 64);
type ColorMaterial = THREE.Material & { map: THREE.Texture | null };

function mesh(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) {
  const item = new THREE.Mesh(geometry, material);
  item.position.set(x, y, z);
  item.castShadow = true;
  item.receiveShadow = true;
  parent.add(item);
  return item;
}

function colaLabel() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024; canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#e21a2d";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const x of [256, 768]) {
    ctx.save();
    ctx.translate(x, 254);
    ctx.rotate(-.16);
    ctx.textAlign = "center";
    ctx.fillStyle = "#fff8ed";
    ctx.font = 'bold italic 88px "Liberation Serif", Georgia, serif';
    ctx.fillText("Coca-Cola", 0, 0, 300);
    ctx.font = "bold 20px sans-serif";
    ctx.fillText("O R I G I N A L   T A S T E", 0, 46);
    ctx.beginPath();
    ctx.moveTo(-225, 104);
    ctx.bezierCurveTo(-120, 47, 25, 171, 228, 80);
    ctx.bezierCurveTo(68, 186, -94, 81, -225, 104);
    ctx.fill();
    ctx.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.offset.x = .25;
  texture.anisotropy = 4;
  return texture;
}

function sampleModel(sample: Sample) {
  const group = new THREE.Group();
  if (sample === "aeropod") {
    const body = pbr("#90a4c4", .66, .24), trim = pbr("#141e32", .4, .26), rim = pbr("#aa99fc", .34, .27);
    mesh(group, ball(.84), body, 0, .24, 0).scale.set(1.14, .43, .88);
    mesh(group, ball(.84), trim, 0, .54, 0).scale.set(1.12, .28, .85);
    mesh(group, torus(.84, .014), rim, 0, .44, 0).rotateX(Math.PI / 2).scale.set(1.02, .79, 1);
    for (const side of [-1, 1]) {
      const bud = new THREE.Group();
      bud.position.set(side * .39, .78, .04);
      bud.rotation.z = side * .31;
      group.add(bud);
      mesh(bud, ball(.28), body).scale.set(.95, 1, .86);
      mesh(bud, ball(.14), trim, side * .15, .012, .13).scale.set(.8, .65, .5);
      mesh(bud, ball(.1), body, 0, -.18, .1).scale.set(1, 2.8, 1);
    }
    mesh(group, ball(.035), new THREE.MeshStandardMaterial({ color: "#bafcff", emissive: "#39dcff", emissiveIntensity: 2 }), 0, .37, .671).scale.set(1.3, .46, .5);
  } else if (sample === "chrono-dial") {
    const metal = pbr("#b8bfd0", .8, .23), rubber = pbr("#211d2f", .15, .55), dial = pbr("#182c39", .35, .23);
    const watch = new THREE.Group();
    watch.rotation.x = .14;
    group.add(watch);
    mesh(watch, torus(.64, .15), rubber).scale.set(.78, 1.35, 1);
    mesh(watch, cylinder(.59, .24), metal, 0, 0, .26).rotateX(Math.PI / 2);
    mesh(watch, cylinder(.52, .035), dial, 0, 0, .393).rotateX(Math.PI / 2);
    mesh(watch, torus(.535, .019), metal, 0, 0, .415);
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6;
      mesh(watch, box(.025, i % 3 === 0 ? .094 : .053, .012), metal, Math.sin(a) * .446, Math.cos(a) * .446, .425).rotateZ(-a);
    }
    for (const [angle, length, color] of [[-.45, .34, "#e6e3ff"], [1.9, .42, "#f4bc6e"]] as const) {
      mesh(watch, box(.027, length, .015), pbr(color), -Math.sin(angle) * length / 2, Math.cos(angle) * length / 2, .445).rotateZ(angle);
    }
    mesh(watch, cylinder(.095, .09), metal, .61, 0, .27).rotateZ(Math.PI / 2);
  } else if (sample === "coca-cola") {
    const red = pbr("#e21a2d", .28, .33, .42), silver = pbr("#c9ccd0", .76, .31);
    const body = pbr("#ffffff", .14, .36, .4);
    body.map = colaLabel();
    mesh(group, cylinder(.57, 1.68), body, 0, 1, 0);
    mesh(group, new THREE.CylinderGeometry(.51, .57, .13, 64), red, 0, 1.905, 0);
    mesh(group, new THREE.CylinderGeometry(.57, .5, .12, 64), red, 0, .1, 0);
    mesh(group, cylinder(.503, .026), silver, 0, 1.963, 0);
    mesh(group, torus(.509, .025), silver, 0, 1.967, 0).rotateX(Math.PI / 2);
    mesh(group, torus(.494, .026), silver, 0, .044, 0).rotateX(Math.PI / 2);
    mesh(group, cylinder(.09, .005), pbr("#606268", .46, .36), 0, 1.977, .16).scale.z = 1.32;
    mesh(group, torus(.089, .024), silver, 0, 1.99, -.012).rotateX(Math.PI / 2).scale.y = 1.52;
    mesh(group, cylinder(.032, .012), silver, 0, 1.995, .052);
  } else {
    const barrel = pbr("#272f3e", .62, .35), metal = pbr("#8797ab", .83, .23), grip = pbr("#141923", .19, .63);
    const lens = new THREE.Group();
    lens.rotation.x = -.13;
    group.add(lens);
    mesh(lens, cylinder(.6, 1.12), barrel).rotateX(Math.PI / 2);
    mesh(lens, cylinder(.65, .22), metal, 0, 0, .53).rotateX(Math.PI / 2);
    mesh(lens, cylinder(.62, .36), grip, 0, 0, .09).rotateX(Math.PI / 2);
    for (let n = 0; n < 44; n++) {
      const angle = n * Math.PI / 22;
      mesh(lens, box(.032, .026, .34), grip, .62 * Math.sin(angle), .62 * Math.cos(angle), .1).rotateZ(-angle);
    }
    mesh(lens, cylinder(.529, .032), grip, 0, 0, .65).rotateX(Math.PI / 2);
    mesh(lens, ball(.46), new THREE.MeshPhysicalMaterial({
      color: "#1b565f", metalness: .62, roughness: .14, clearcoat: 1, iridescence: .8, emissive: "#392576", emissiveIntensity: .15,
    }), 0, 0, .657).scale.z = .21;
    mesh(lens, torus(.54, .02), pbr("#ae8cff", .5, .25), 0, 0, .653);
  }
  return group;
}

function release(root: THREE.Object3D) {
  const textures = new Set<THREE.Texture>(), materials = new Set<THREE.Material>(), geometries = new Set<THREE.BufferGeometry>();
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    geometries.add(child.geometry);
    for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
      materials.add(material);
      Object.values(material).forEach((value) => { if (value instanceof THREE.Texture) textures.add(value); });
    }
  });
  textures.forEach((texture) => {
    texture.dispose();
    if (typeof ImageBitmap !== "undefined" && texture.image instanceof ImageBitmap) texture.image.close();
  });
  materials.forEach((material) => material.dispose());
  geometries.forEach((geometry) => geometry.dispose());
}

function environment(renderer: THREE.WebGLRenderer) {
  const room = new THREE.Scene();
  room.background = new THREE.Color("#636775");
  for (const [x, y, z, w, h, power] of [[-4, 4, 3, 3, 5, 4], [4, 2, 1, 2, 3, 2], [0, 4, -4, 6, 1.6, 4.5]]) {
    const softbox = mesh(room, new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(power) }), x, y, z);
    softbox.lookAt(0, 0, 0);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(room, .045);
  pmrem.dispose();
  release(room);
  return target;
}

const modelExtensions = /\.(glb|gltf|stl|usdz)$/i;
const imageExtensions = /\.(png|jpe?g|webp|svg)$/i;

async function loadUsdz(file: File) {
  const buffer = await file.arrayBuffer();
  if (buffer.byteLength < 4 || new DataView(buffer).getUint32(0) !== 0x504b0304) throw new Error();
  const { USDLoader } = await import("three/addons/loaders/USDLoader.js");
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (!url.startsWith("blob:")) throw new Error();
    return url;
  });
  const object = await new Promise<THREE.Group>((resolve, reject) => new USDLoader(manager).parse(buffer, "", resolve, reject));
  object.traverse((child) => {
    if (child instanceof THREE.Mesh && !child.geometry.hasAttribute("normal")) child.geometry.computeVertexNormals();
  });
  return object;
}

export async function loadStudioObject(files: File[]): Promise<{ object: THREE.Object3D; kind: AssetKind; name: string }> {
  const file = files.find((item) => modelExtensions.test(item.name)) ?? files.find((item) => imageExtensions.test(item.name));
  if (!file) throw new Error("Choose a GLB, GLTF, STL, USDZ, PNG, JPEG, WebP, or SVG file.");
  if (files.reduce((size, item) => size + item.size, 0) > 32 * 1024 * 1024) throw new Error("Choose files totaling 32 MB or less.");
  const format = file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase();
  try {
    let object: THREE.Object3D;
    let kind: AssetKind;
    if (format === "glb" || format === "gltf") {
      const manager = new THREE.LoadingManager();
      const urls = new Map<File, string>();
      const local = new URL("studio-upload/", location.origin);
      manager.setURLModifier((url) => {
        if (/^(data:|blob:)/.test(url)) return url;
        const address = new URL(url, local);
        const name = decodeURIComponent(address.pathname.split("/").pop() ?? "");
        const companion = address.origin === local.origin && address.pathname.startsWith(local.pathname) && files.find((item) => item !== file && item.name === name);
        if (!companion) throw new Error("Only local model resources are supported.");
        if (!urls.has(companion)) urls.set(companion, URL.createObjectURL(companion));
        return urls.get(companion)!;
      });
      try {
        object = (await new GLTFLoader(manager).parseAsync(await file.arrayBuffer(), local.href)).scene;
      } finally {
        urls.forEach((url) => URL.revokeObjectURL(url));
      }
      kind = format;
    } else if (format === "stl") {
      const geometry = new STLLoader().parse(await file.arrayBuffer());
      geometry.computeVertexNormals();
      geometry.rotateX(-Math.PI / 2);
      const group = new THREE.Group();
      mesh(group, geometry, pbr("#8ca4c9", .62, .31));
      object = group;
      kind = "stl";
    } else if (format === "usdz") {
      object = await loadUsdz(file);
      kind = "usdz";
    } else {
      const url = URL.createObjectURL(file);
      let texture: THREE.Texture;
      try { texture = await new THREE.TextureLoader().loadAsync(url); }
      finally { URL.revokeObjectURL(url); }
      const image = texture.image as HTMLImageElement;
      texture.colorSpace = THREE.SRGBColorSpace;
      const aspect = image.naturalWidth / image.naturalHeight;
      if (!Number.isFinite(aspect) || aspect <= 0) {
        texture.dispose();
        throw new Error();
      }
      const width = 2 * Math.min(1, aspect), height = 2 * Math.min(1, 1 / aspect);
      const group = new THREE.Group();
      const frame = new THREE.Shape().moveTo(.04, 0).lineTo(width + .08, 0)
        .quadraticCurveTo(width + .12, 0, width + .12, .04).lineTo(width + .12, height + .08)
        .quadraticCurveTo(width + .12, height + .12, width + .08, height + .12).lineTo(.04, height + .12)
        .quadraticCurveTo(0, height + .12, 0, height + .08).lineTo(0, .04).quadraticCurveTo(0, 0, .04, 0);
      const backing = new THREE.ExtrudeGeometry(frame, { depth: .095, bevelSize: .035, bevelThickness: .035, bevelSegments: 3 });
      mesh(group, backing, pbr("#53647e", .72), -width / 2 - .06, -.06, -.095);
      mesh(group, new THREE.PlaneGeometry(width, height), new THREE.MeshStandardMaterial({ map: texture, transparent: true, roughness: .66, emissiveMap: texture, emissive: "#323232" }), 0, height / 2, .037);
      object = group;
      kind = "image";
    }
    return { object, kind, name: file.name };
  } catch {
    if (format === "usdz") throw new Error("Could not open this USDZ. Export a self-contained .usdz file with its mesh and textures.");
    throw new Error(format === "gltf" || format === "glb"
      ? "Could not open this model. Include its local .bin and texture files, or try a self-contained GLB."
      : "Could not open this file. Check that it is a valid model or image.");
  }
}

export class StudioEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(37, 1, .1, 60);
  private controls: OrbitControls;
  private env: THREE.WebGLRenderTarget;
  private pedestal = new THREE.Group();
  private platform: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
  private ring: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private cyclorama: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private pivot = new THREE.Group();
  private model?: THREE.Object3D;
  private originalMaps = new Map<ColorMaterial, THREE.Texture>();
  private kind: AssetKind = "sample";
  private lights = lightNames.map(() => new THREE.DirectionalLight());
  private settings = initialStudioSettings;
  private frame = 0;
  private lastTime = 0;
  private motionStart = 0;
  private cameraStart = 0;
  private dragging = false;
  private angle = 0;
  private afterRender?: () => void;
  private fullscreenSize?: [number, number];
  private recording = false;
  private cancelRecording?: () => void;
  private disposed = false;
  private contextLost: (event: Event) => void;

  constructor(private canvas: HTMLCanvasElement, onContextLost: () => void) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.env = environment(this.renderer);
    this.scene.environment = this.env.texture;
    this.scene.add(this.pedestal, this.pivot);

    const floor = new THREE.CurvePath<THREE.Vector2>();
    floor.add(new THREE.LineCurve(new THREE.Vector2(50, 0), new THREE.Vector2(-5, 0)));
    floor.add(new THREE.QuadraticBezierCurve(new THREE.Vector2(-5, 0), new THREE.Vector2(-11, 0), new THREE.Vector2(-11, 6)));
    floor.add(new THREE.LineCurve(new THREE.Vector2(-11, 6), new THREE.Vector2(-11, 24)));
    const rows = floor.getPoints(24);
    const sweep = new THREE.BufferGeometry();
    sweep.setAttribute("position", new THREE.Float32BufferAttribute(rows.flatMap(({ x, y }) => [-30, y, x, 30, y, x]), 3));
    sweep.setIndex(rows.slice(1).flatMap((_, n) => [2 * n, 2 * n + 1, 2 * n + 2, 2 * n + 1, 2 * n + 3, 2 * n + 2]));
    sweep.computeVertexNormals();
    this.cyclorama = new THREE.Mesh(sweep, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 1 }));
    this.cyclorama.receiveShadow = true;
    this.scene.add(this.cyclorama);
    const contact = mesh(this.scene, new THREE.PlaneGeometry(10, 10), new THREE.ShadowMaterial({ opacity: .2 }), 0, .004, 0);
    contact.rotation.x = -Math.PI / 2;
    contact.castShadow = false;
    this.platform = new THREE.Mesh(cylinder(1.6, .24), pbr("#77698a", .38, .49));
    this.platform.position.y = .12;
    this.platform.castShadow = this.platform.receiveShadow = true;
    this.pedestal.add(this.platform);
    this.ring = new THREE.Mesh(torus(1.578, .02), new THREE.MeshStandardMaterial({ emissiveIntensity: .55, metalness: .35 }));
    this.ring.rotation.x = Math.PI / 2;
    this.ring.position.y = .075;
    this.pedestal.add(this.ring);

    this.lights.forEach((light, i) => {
      light.target.position.y = .9;
      if (i !== 1) {
        light.castShadow = true;
        light.shadow.mapSize.set(1024, 1024);
        Object.assign(light.shadow.camera, { left: -3.5, right: 3.5, top: 3.5, bottom: -3.5, near: .1, far: 15 });
        light.shadow.camera.updateProjectionMatrix();
        light.shadow.radius = 3;
        light.shadow.normalBias = .025;
        light.shadow.bias = -.00015;
      }
      this.scene.add(light, light.target);
    });
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 13;
    this.controls.maxPolarAngle = Math.PI * .515;
    this.controls.addEventListener("start", () => { this.dragging = true; });
    this.controls.addEventListener("end", () => { this.dragging = false; });
    this.update(initialStudioSettings);
    this.setSample("aeropod");
    this.contextLost = (event) => {
      event.preventDefault();
      this.dispose();
      onContextLost();
    };
    canvas.addEventListener("webglcontextlost", this.contextLost);
    this.frame = requestAnimationFrame(this.tick);
  }

  update(settings: StudioSettings) {
    if (settings.preset !== this.settings.preset || !this.motionStart) this.motionStart = performance.now();
    if (settings.camera !== this.settings.camera || settings.aspect !== this.settings.aspect || !this.cameraStart) {
      this.cameraStart = performance.now();
      this.setCamera(settings.camera, settings.aspect);
    }
    this.settings = settings;
    this.resize();
    this.scene.background = new THREE.Color(settings.background);
    this.scene.fog = new THREE.FogExp2(settings.background, .064);
    this.cyclorama.material.color.set(settings.background);
    this.scene.environmentIntensity = settings.preset === "chiaroscuro" ? .29 : .75;
    this.pedestal.visible = settings.pedestal !== "none";
    this.pivot.position.y = settings.pedestal === "none" ? .012 : settings.pedestal === "floating-glass" ? .35 : .24;
    this.platform.position.y = this.pivot.position.y - .12;
    this.ring.position.y = this.platform.position.y - .045;
    this.platform.material.color.set(settings.pedestal === "obsidian" ? "#101522" : settings.accent);
    this.platform.material.metalness = settings.pedestal === "obsidian" ? .8 : .38;
    this.platform.material.roughness = settings.pedestal === "matte-disc" ? .55 : .16;
    this.platform.material.transparent = settings.pedestal === "floating-glass";
    this.platform.material.opacity = settings.pedestal === "floating-glass" ? .62 : 1;
    this.platform.material.needsUpdate = true;
    this.ring.material.color.set(settings.accent);
    this.ring.material.emissive.set(settings.accent);
  }

  setFullscreenSize(width?: number, height?: number) {
    this.fullscreenSize = width && height ? [width, height] : undefined;
    this.resize();
  }

  private resize() {
    const [width, height] = aspectRatios[this.settings.aspect];
    const fullscreen = this.recording ? undefined : this.fullscreenSize;
    const [viewWidth, viewHeight] = fullscreen ?? [width, height];
    const scale = fullscreen ? Math.min(window.devicePixelRatio || 1, 1.5, 1920 / Math.max(viewWidth, viewHeight)) : this.recording ? 1 : .65;
    const w = Math.max(1, Math.round(viewWidth * scale)), h = Math.max(1, Math.round(viewHeight * scale));
    if (this.canvas.width !== w || this.canvas.height !== h) this.renderer.setSize(w, h, false);
    this.camera.aspect = viewWidth / viewHeight;
    this.camera.zoom = fullscreen ? Math.min(1, this.camera.aspect / Math.min(1, width / height)) : 1;
    this.camera.updateProjectionMatrix();
  }

  private setCamera(camera: Camera, aspect: AspectRatio, phase = 0) {
    const tall = aspect === "9:16" ? 1.38 : 1;
    this.controls.target.set(camera === "macro-sweep" ? .13 * Math.sin(phase) : 0, camera === "low-angle" ? 1.03 : 1.13, 0);
    if (camera === "low-angle") this.camera.position.set(1.5 * tall, 1.08, 4.7 * tall);
    else if (camera === "macro-sweep") this.camera.position.set(Math.sin(phase) * 1.16, 2.14 + Math.cos(phase) * .23, 3.94 * tall);
    else this.camera.position.set(.1, 2.62, 5.5 * tall);
    this.controls.update();
  }

  setSample(sample: Sample) { this.setObject(sampleModel(sample), "sample"); }

  setObject(object: THREE.Object3D, kind: AssetKind) {
    if (this.disposed) { release(object); return; }
    const bounds = new THREE.Box3().setFromObject(object, true);
    const size = bounds.getSize(new THREE.Vector3());
    const max = Math.max(size.x, size.y, size.z);
    if (!Number.isFinite(max) || max <= 0) {
      release(object);
      throw new Error("This model does not contain displayable geometry.");
    }
    const center = bounds.getCenter(new THREE.Vector3());
    const normalized = new THREE.Group();
    normalized.add(object);
    normalized.scale.setScalar(2.18 / max);
    object.position.sub(new THREE.Vector3(center.x, bounds.min.y, center.z));
    object.traverse((child) => { if (child instanceof THREE.Mesh) { child.castShadow = true; child.receiveShadow = true; } });
    if (this.model) { this.restoreTextures(); release(this.model); this.model.removeFromParent(); }
    this.kind = kind;
    this.angle = 0;
    this.model = normalized;
    this.pivot.add(normalized);
  }

  private colorMaps() {
    const maps = new Map<THREE.Texture, { image: HTMLImageElement | HTMLCanvasElement | ImageBitmap; materials: Set<ColorMaterial> }>();
    if (this.kind === "sample" || this.kind === "image") return maps;
    this.model?.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
        const map = (material as Partial<ColorMaterial>).map;
        const image = map?.image;
        if (!map || !(image instanceof HTMLImageElement || image instanceof HTMLCanvasElement || (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap))
          || !image.width || !image.height) continue;
        if (!maps.has(map)) maps.set(map, { image, materials: new Set() });
        maps.get(map)!.materials.add(material);
      }
    });
    return maps;
  }

  hasColorMaps() { return this.colorMaps().size > 0; }

  async reduceTextureShadows(assess: (image: string) => Promise<{ strength: number; ai: boolean; charged: boolean }>) {
    const model = this.model;
    const maps = [...this.colorMaps()].slice(0, 4);
    if (!maps.length) throw new Error("This model has no supported color textures to enhance.");
    const preview = document.createElement("canvas");
    preview.width = 192 * Math.min(maps.length, 2); preview.height = 192 * Math.ceil(maps.length / 2);
    const previewCtx = preview.getContext("2d")!;
    previewCtx.fillStyle = "#808080";
    previewCtx.fillRect(0, 0, preview.width, preview.height);
    maps.forEach(([, { image }], i) => {
      const { width, height } = image;
      const scale = 192 / Math.max(width, height);
      previewCtx.drawImage(image, 192 * (i % 2) + (192 - width * scale) / 2, 192 * Math.floor(i / 2) + (192 - height * scale) / 2, width * scale, height * scale);
    });
    const { strength, ai, charged } = await assess(preview.toDataURL("image/jpeg", .76));
    if (this.disposed || this.model !== model || !strength) return { applied: false, ai, charged };
    const enhancedMaps = maps.map(([original, { image, materials }]) => {
      const canvas = document.createElement("canvas");
      const { width, height } = image;
      const scale = Math.min(1, 2048 / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext("2d", { willReadFrequently: true })!.drawImage(image, 0, 0, canvas.width, canvas.height);
      liftTextureShadows(canvas, strength);
      const enhanced = original.clone();
      enhanced.source = new THREE.Source(canvas);
      enhanced.needsUpdate = true;
      return { original, enhanced, materials };
    });
    for (const { original, enhanced, materials } of enhancedMaps) {
      for (const material of materials) {
        this.originalMaps.set(material, original);
        material.map = enhanced;
        material.needsUpdate = true;
      }
    }
    return { applied: true, ai, charged };
  }

  restoreTextures() {
    const enhanced = new Set<THREE.Texture>();
    for (const [material, map] of this.originalMaps) {
      if (material.map) enhanced.add(material.map);
      material.map = map;
      material.needsUpdate = true;
    }
    enhanced.forEach((texture) => texture.dispose());
    this.originalMaps.clear();
  }

  private tick = (time: number) => {
    const delta = Math.min(.05, (time - (this.lastTime || time)) / 1000);
    this.lastTime = time;
    const { rotate, speed, preset, rig, camera, aspect } = this.settings;
    if (rotate) this.angle = (this.angle + radians(speed) * delta) % (2 * Math.PI);
    this.pivot.rotation.y = this.kind === "image" ? Math.sin(this.angle * 2) * .43 : this.angle;
    const [moving, sweep, rise, pulse, rate] = lighting[preset].motion;
    const phase = (time - this.motionStart) / 1000 * rate;
    lightNames.forEach((name, i) => {
      const setting = rig[name];
      const az = radians(setting.azimuth + (name === moving ? sweep * Math.sin(phase) : 0));
      const el = radians(THREE.MathUtils.clamp(setting.elevation + (name === moving ? rise * Math.sin(phase * .7) : 0), 0, 89));
      const light = this.lights[i];
      light.position.set(5 * Math.sin(az) * Math.cos(el), .9 + 5 * Math.sin(el), 5 * Math.cos(az) * Math.cos(el));
      const [r, g, b] = kelvinToRgb(setting.kelvin);
      light.color.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace).multiply(new THREE.Color(setting.tint));
      light.intensity = Math.max(0, setting.intensity * (name === moving ? 1 + pulse * .4 * Math.sin(phase * 1.7) : 1));
    });
    if (camera === "macro-sweep" && !this.dragging) this.setCamera(camera, aspect, (time - this.cameraStart) / 1700);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.afterRender?.();
    this.frame = requestAnimationFrame(this.tick);
  };

  async recordTurntableVideo(seconds: number, title: string, cta: string, musicUrl?: string) {
    if (this.recording || this.disposed) throw new Error("The studio is not ready to record.");
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) throw new Error("This browser does not support video recording. Try a current Chrome, Edge, Firefox, or Safari.");
    const formats = musicUrl
      ? ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/mp4;codecs=avc1.42001E,mp4a.40.2", "video/mp4", "video/webm"]
      : ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/mp4;codecs=avc1.42001E", "video/mp4", "video/webm"];
    const format = formats.find((mime) => MediaRecorder.isTypeSupported(mime));
    if (!format) throw new Error("No supported WebM or MP4 encoder was found.");
    const canvas = document.createElement("canvas");
    const [width, height] = aspectRatios[this.settings.aspect];
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not initialize the video compositor.");
    const draw = () => {
      ctx.drawImage(this.canvas, 0, 0, width, height);
      overlay(ctx, width, height, title, cta, this.settings.accent);
    };
    const stream = canvas.captureStream(30);
    let audio: AudioContext | undefined;
    let source: AudioBufferSourceNode | undefined;
    this.recording = true;
    try {
      if (musicUrl) {
        if (!window.AudioContext) throw new Error("This browser does not support recording with music.");
        audio = new AudioContext();
        try {
          await audio.resume();
          const response = await fetch(musicUrl);
          if (!response.ok) throw new Error();
          source = audio.createBufferSource();
          source.buffer = await audio.decodeAudioData(await response.arrayBuffer());
        } catch {
          throw new Error("Could not load this soundtrack. Choose a built-in track or a supported audio file.");
        }
        const output = audio.createMediaStreamDestination();
        source.loop = true;
        const level = audio.createGain();
        level.gain.value = .65;
        source.connect(level).connect(output);
        stream.addTrack(output.stream.getAudioTracks()[0]);
      }
      if (this.disposed) throw new Error("The studio is not ready to record.");
      const recorder = new MediaRecorder(stream, { mimeType: format, videoBitsPerSecond: 3_500_000, ...(source && { audioBitsPerSecond: 96_000 }) });
      const parts: Blob[] = [];
      this.controls.enabled = false;
      this.resize();
      this.afterRender = draw;
      const blob = await new Promise<Blob>((resolve, reject) => {
        const timer = window.setTimeout(() => { if (recorder.state !== "inactive") recorder.stop(); }, seconds * 1000);
        const fail = () => { clearTimeout(timer); reject(new Error("Recording was interrupted. Keep the studio open and try again.")); };
        this.cancelRecording = fail;
        recorder.ondataavailable = (event) => { if (event.data.size) parts.push(event.data); };
        recorder.onerror = fail;
        recorder.onstop = () => { clearTimeout(timer); resolve(new Blob(parts, { type: format.split(";")[0] })); };
        try { recorder.start(); source?.start(); }
        catch { fail(); }
      });
      if (!blob.size || blob.size > maxVideoBytes) throw new Error("No usable video was captured. Keep the tab visible or try a shorter clip.");
      return { blob, mimeType: blob.type as VideoType };
    } finally {
      stream.getTracks().forEach((track) => track.stop());
      if (audio) void audio.close().catch(() => {});
      this.recording = false;
      this.controls.enabled = true;
      this.cancelRecording = undefined;
      this.afterRender = undefined;
      if (!this.disposed) this.resize();
    }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.canvas.removeEventListener("webglcontextlost", this.contextLost);
    this.cancelRecording?.();
    this.controls.dispose();
    this.lights.forEach((light) => light.shadow.dispose());
    this.env.dispose();
    this.restoreTextures();
    release(this.scene);
    this.renderer.dispose();
  }
}

function overlay(ctx: CanvasRenderingContext2D, width: number, height: number, title: string, cta: string, accent: string) {
  if (!title && !cta) return;
  const scale = Math.min(width, height) / 720;
  const x = width * .0625, y = height * .92;
  const gradient = ctx.createLinearGradient(0, height * .57, 0, height);
  gradient.addColorStop(0, "transparent"); gradient.addColorStop(1, "rgba(13, 12, 24, .88)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, height * .57, width, height * .43);
  ctx.textBaseline = "middle";
  if (title) {
    ctx.font = `700 ${48 * scale}px system-ui`;
    ctx.fillStyle = "#fff";
    ctx.fillText(title, x, cta ? y - 65 * scale : y, width - 2 * x);
  }
  if (cta) {
    ctx.font = `700 ${27 * scale}px system-ui`;
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(x, y - 23 * scale, Math.min(ctx.measureText(cta).width + 34 * scale, width - x * 2), 46 * scale, 14 * scale);
    ctx.fill();
    ctx.fillStyle = "#141322";
    const rgb = Number.parseInt(accent.slice(1), 16);
    if ((.299 * (rgb >> 16) + .587 * (rgb >> 8 & 255) + .114 * (rgb & 255)) < 135) ctx.fillStyle = "#fff";
    ctx.fillText(cta, x + 17 * scale, y, width - 2 * x - 34 * scale);
  }
}
