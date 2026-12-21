import { useEffect, useRef, useState } from "react";
import { Alert, Box, Button } from "@mui/material";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";

const pointMaterial = (geometry: THREE.BufferGeometry) => new THREE.PointsMaterial({
  size: 0.008, color: geometry.hasAttribute("color") ? 0xffffff : 0x8ca4c9, vertexColors: geometry.hasAttribute("color"),
});

async function parse(data: ArrayBuffer, type: string): Promise<THREE.Object3D> {
  if (type === "model/gltf-binary") {
    const manager = new THREE.LoadingManager().setURLModifier(url => {
      if (!/^(blob:|data:)/.test(url)) throw new Error("Only embedded model resources are supported.");
      return url;
    });
    return (await new GLTFLoader(manager).parseAsync(data, "")).scene;
  }
  if (type === "application/x-ply") {
    const geometry = new PLYLoader().parse(data);
    if (!geometry.index) return new THREE.Points(geometry, pointMaterial(geometry));
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x8ca4c9, side: THREE.DoubleSide }));
  }
  if (type !== "application/x-splat" || !data.byteLength || data.byteLength % 32) throw new Error("Unsupported 3D file.");
  const view = new DataView(data);
  const count = data.byteLength / 32;
  const positions = new Float32Array(count * 3), colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    for (let axis = 0; axis < 3; axis++) {
      positions[i * 3 + axis] = view.getFloat32(i * 32 + axis * 4, true);
      colors[i * 3 + axis] = view.getUint8(i * 32 + 24 + axis) / 255;
    }
  }
  const geometry = new THREE.BufferGeometry()
    .setAttribute("position", new THREE.BufferAttribute(positions, 3))
    .setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return new THREE.Points(geometry, pointMaterial(geometry));
}

function release(object: THREE.Object3D) {
  object.traverse(child => {
    if (!(child instanceof THREE.Mesh) && !(child instanceof THREE.Points)) return;
    child.geometry.dispose();
    for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
      material.dispose();
    }
  });
}

export default function Preview3D({ url, type }: { url: string; type: string }) {
  const mount = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!open || !mount.current) return;
    const element = mount.current, abort = new AbortController();
    let object: THREE.Object3D | undefined, renderer: THREE.WebGLRenderer | undefined;
    let controls: OrbitControls | undefined, observer: ResizeObserver | undefined;
    async function render() {
      const response = await fetch(url, { signal: abort.signal });
      if (!response.ok) throw new Error();
      const preview = await parse(await response.arrayBuffer(), type);
      if (abort.signal.aborted) { release(preview); return; }
      object = preview;
      const bounds = new THREE.Box3().setFromObject(object);
      const diameter = bounds.getSize(new THREE.Vector3()).length();
      if (!Number.isFinite(diameter) || diameter <= 0) throw new Error();
      const scene = new THREE.Scene(), pivot = new THREE.Group();
      pivot.add(object);
      object.position.sub(bounds.getCenter(new THREE.Vector3()));
      pivot.scale.setScalar(2 / diameter);
      scene.add(pivot, new THREE.HemisphereLight(0xffffff, 0x42516c, 2));
      const light = new THREE.DirectionalLight(0xffffff, 2);
      light.position.set(3, 4, 2); scene.add(light);
      const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
      camera.position.set(2, 1.5, 3);
      const surface = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer = surface;
      element.appendChild(surface.domElement);
      controls = new OrbitControls(camera, surface.domElement);
      const draw = () => surface.render(scene, camera);
      controls.addEventListener("change", draw);
      observer = new ResizeObserver(() => {
        if (!element.clientWidth) return;
        surface.setSize(element.clientWidth, element.clientHeight);
        camera.aspect = element.clientWidth / element.clientHeight;
        camera.updateProjectionMatrix();
        draw();
      });
      observer.observe(element);
    }
    void render().catch(() => { if (!abort.signal.aborted) setError(true); });
    return () => {
      abort.abort();
      observer?.disconnect(); controls?.dispose();
      if (renderer) { renderer.domElement.remove(); renderer.dispose(); }
      if (object) release(object);
    };
  }, [open, url, type]);
  return <Box>
    <Button onClick={() => { setError(false); setOpen(!open); }}>{open ? "Hide 3D preview" : "Preview 3D"}</Button>
    {open && (error ? <Alert severity="warning">Could not preview this 3D file. You can still download it.</Alert>
      : <Box ref={mount} aria-label="Interactive 3D preview" sx={{ height: 300, bgcolor: "action.hover", overflow: "hidden" }} />)}
  </Box>;
}
