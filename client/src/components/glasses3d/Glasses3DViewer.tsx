import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import * as THREE from 'three';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  GlassesIcon,
  RotateClockwiseIcon,
  SwipeDown01Icon,
  Tap01Icon,
  ViewIcon,
} from '@hugeicons/core-free-icons';
import {
  G2_HUD_HEIGHT,
  G2_HUD_WIDTH,
  renderHudToCanvas,
  type GlassesHudState,
} from './hudCanvas';

export interface Glasses3DViewerProps {
  hud: GlassesHudState;
  isListening?: boolean;
  audioLevel?: number;
  viewMode?: '3d' | 'lens';
  onToggleViewMode?: (mode: '3d' | 'lens') => void;
  onSimulateTap?: () => void;
  onSimulateSwipe?: () => void;
  className?: string;
}

const DEFAULT_YAW = -0.16;
const DEFAULT_PITCH = 0.05;
const MAX_YAW = 0.85;
const MAX_PITCH = 0.35;
const DRAG_SENSITIVITY_X = 0.0072;
const DRAG_SENSITIVITY_Y = 0.0048;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clampUnit(value: number | undefined): number {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return 0;
  }
  return clamp(value, 0, 1);
}

function sampleLensContourPoints(
  halfWidth: number,
  halfHeight: number,
  side: -1 | 1,
  segments = 72,
): THREE.Vector2[] {
  const points: THREE.Vector2[] = [];
  const exponent = 2 / 4.6;

  for (let i = 0; i < segments; i += 1) {
    const theta = (i / segments) * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    const sx = Math.sign(cosT) * Math.pow(Math.abs(cosT), exponent);
    const sy = Math.sign(sinT) * Math.pow(Math.abs(sinT), exponent);

    const lowerWeight = Math.max(0, -sy);
    const upperWeight = Math.max(0, sy);
    const outerSideWeight = Math.max(0, sx * side);
    const innerSideWeight = Math.max(0, -sx * side);

    const cheekTaper = 1 - 0.06 * lowerWeight;
    const nasalInset = innerSideWeight * lowerWeight * 0.045;
    const browLift = upperWeight * outerSideWeight * 0.032;

    const x = sx * halfWidth * cheekTaper + side * nasalInset;
    const y = sy * halfHeight + browLift;

    points.push(new THREE.Vector2(x, y));
  }

  return points;
}

function createLensRimGeometry(side: -1 | 1): THREE.ExtrudeGeometry {
  const innerHalfW = 0.61;
  const innerHalfH = 0.44;
  const rimSide = 0.072;
  const rimVertical = 0.082;

  const outerPoints = sampleLensContourPoints(
    innerHalfW + rimSide,
    innerHalfH + rimVertical,
    side,
    72,
  );
  const innerPoints = sampleLensContourPoints(innerHalfW, innerHalfH, side, 72);

  const shape = new THREE.Shape(outerPoints);
  const hole = new THREE.Path([...innerPoints].reverse());
  shape.holes.push(hole);

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.086,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.016,
    bevelSegments: 4,
    curveSegments: 24,
  });

  geometry.translate(0, 0, -0.043);
  return geometry;
}

function createOpticalLensGeometry(side: -1 | 1): THREE.ExtrudeGeometry {
  const points = sampleLensContourPoints(0.625, 0.455, side, 64);
  const shape = new THREE.Shape(points);

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.02,
    bevelEnabled: false,
    curveSegments: 24,
  });

  geometry.translate(0, 0, -0.01);
  return geometry;
}

function createBrowBridgeGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.24, 0.165);
  shape.quadraticCurveTo(0, 0.215, 0.24, 0.165);
  shape.lineTo(0.24, 0.045);
  shape.quadraticCurveTo(0, 0.125, -0.24, 0.045);
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.074,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.013,
    bevelSegments: 4,
  });

  geometry.translate(0, 0, -0.037);
  return geometry;
}

function createEndpieceLugGeometry(side: -1 | 1): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const innerX = side * 1.43;
  const outerX = side * 1.665;
  const minX = Math.min(innerX, outerX);
  const maxX = Math.max(innerX, outerX);
  const r = 0.036;
  const topY = 0.275;
  const botY = 0.145;

  shape.moveTo(minX + r, botY);
  shape.lineTo(maxX - r, botY);
  shape.quadraticCurveTo(maxX, botY, maxX, botY + r);
  shape.lineTo(maxX, topY - r);
  shape.quadraticCurveTo(maxX, topY, maxX - r, topY);
  shape.lineTo(minX + r, topY);
  shape.quadraticCurveTo(minX, topY, minX, topY - r);
  shape.lineTo(minX, botY + r);
  shape.quadraticCurveTo(minX, botY, minX + r, botY);

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.084,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 3,
  });

  geometry.translate(0, 0, -0.042);
  return geometry;
}

function createTempleArmGeometry(side: -1 | 1): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(side * 1.635, 0.21, -0.065),
    new THREE.Vector3(side * 1.685, 0.21, -0.68),
    new THREE.Vector3(side * 1.705, 0.19, -1.62),
    new THREE.Vector3(side * 1.665, 0.105, -2.34),
    new THREE.Vector3(side * 1.585, -0.115, -2.84),
    new THREE.Vector3(side * 1.525, -0.35, -3.12),
  ]);

  const stations = 48;
  const radialSegments = 16;
  const worldUp = new THREE.Vector3(0, 1, 0);
  const positions: number[] = [];
  const indices: number[] = [];
  const ringStarts: number[] = [];

  const profileEx = 2 / 3.4;

  for (let i = 0; i <= stations; i += 1) {
    const t = i / stations;
    const center = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();

    const right = new THREE.Vector3().crossVectors(tangent, worldUp).normalize();
    const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

    let halfHeight: number;
    let halfWidth: number;

    if (t < 0.36) {
      const k = t / 0.36;
      halfHeight = THREE.MathUtils.lerp(0.072, 0.064, k);
      halfWidth = THREE.MathUtils.lerp(0.044, 0.042, k);
    } else if (t < 0.88) {
      const k = (t - 0.36) / 0.52;
      halfHeight = THREE.MathUtils.lerp(0.064, 0.045, k);
      halfWidth = THREE.MathUtils.lerp(0.042, 0.027, k);
    } else {
      const k = (t - 0.88) / 0.12;
      const tipEase = Math.cos(k * Math.PI * 0.44);
      halfHeight = 0.045 * Math.max(0.28, tipEase);
      halfWidth = 0.027 * Math.max(0.32, tipEase);
    }

    ringStarts.push(positions.length / 3);

    for (let j = 0; j < radialSegments; j += 1) {
      const angle = (j / radialSegments) * Math.PI * 2;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const rx = Math.sign(c) * Math.pow(Math.abs(c), profileEx) * halfWidth;
      const ry = Math.sign(s) * Math.pow(Math.abs(s), profileEx) * halfHeight;

      const vx = center.x + right.x * rx + up.x * ry;
      const vy = center.y + right.y * rx + up.y * ry;
      const vz = center.z + right.z * rx + up.z * ry;

      positions.push(vx, vy, vz);
    }
  }

  for (let i = 0; i < stations; i += 1) {
    const currStart = ringStarts[i];
    const nextStart = ringStarts[i + 1];

    for (let j = 0; j < radialSegments; j += 1) {
      const jNext = (j + 1) % radialSegments;
      const currA = currStart + j;
      const currB = currStart + jNext;
      const nextA = nextStart + j;
      const nextB = nextStart + jNext;

      indices.push(currA, nextA, nextB);
      indices.push(currA, nextB, currB);
    }
  }

  const startCenter = curve.getPointAt(0);
  const startCenterIdx = positions.length / 3;
  positions.push(startCenter.x, startCenter.y, startCenter.z);
  for (let j = 0; j < radialSegments; j += 1) {
    const jNext = (j + 1) % radialSegments;
    indices.push(startCenterIdx, ringStarts[0] + j, ringStarts[0] + jNext);
  }

  const endCenter = curve.getPointAt(1);
  const endCenterIdx = positions.length / 3;
  positions.push(endCenter.x, endCenter.y, endCenter.z);
  const lastRingStart = ringStarts[stations];
  for (let j = 0; j < radialSegments; j += 1) {
    const jNext = (j + 1) % radialSegments;
    indices.push(endCenterIdx, lastRingStart + jNext, lastRingStart + j);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#F2F4F7');

  const panelGeo = new THREE.PlaneGeometry(1, 1);
  const topPanelMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const sidePanelMat = new THREE.MeshBasicMaterial({ color: 0xe6ebf2 });
  const rimPanelMat = new THREE.MeshBasicMaterial({ color: 0xcbd3df });

  const topStrip = new THREE.Mesh(panelGeo, topPanelMat);
  topStrip.position.set(0, 6, 1.5);
  topStrip.rotation.x = Math.PI / 2;
  topStrip.scale.set(10, 3.2, 1);
  envScene.add(topStrip);

  const keyStrip = new THREE.Mesh(panelGeo, sidePanelMat);
  keyStrip.position.set(6, 2.5, 4);
  keyStrip.lookAt(0, 0, 0);
  keyStrip.scale.set(5.5, 4.5, 1);
  envScene.add(keyStrip);

  const rimStrip = new THREE.Mesh(panelGeo, rimPanelMat);
  rimStrip.position.set(-6, 1.8, -4.5);
  rimStrip.lookAt(0, 0, 0);
  rimStrip.scale.set(6.5, 3.2, 1);
  envScene.add(rimStrip);

  const renderTarget = pmrem.fromScene(envScene, 0.04);

  panelGeo.dispose();
  topPanelMat.dispose();
  sidePanelMat.dispose();
  rimPanelMat.dispose();
  pmrem.dispose();

  return renderTarget;
}

interface BuiltGlassesRig {
  root: THREE.Group;
  ledMaterial: THREE.MeshStandardMaterial;
  ledLight: THREE.PointLight;
  dispose: () => void;
}

function buildEvenG2GlassesRig(hudTexture: THREE.CanvasTexture): BuiltGlassesRig {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(geo: T): T => {
    geometries.push(geo);
    return geo;
  };
  const trackMat = <T extends THREE.Material>(mat: T): T => {
    materials.push(mat);
    return mat;
  };

  const frameMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1d2026,
      roughness: 0.34,
      metalness: 0.42,
    }),
  );

  const titaniumMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xa6acb5,
      roughness: 0.22,
      metalness: 0.85,
    }),
  );

  const nosePadMaterial = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xdce3ec,
      roughness: 0.18,
      metalness: 0.02,
      clearcoat: 0.8,
      clearcoatRoughness: 0.14,
      transparent: true,
      opacity: 0.52,
    }),
  );

  const lensMaterial = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b120e,
      roughness: 0.08,
      metalness: 0.05,
      clearcoat: 0.45,
      clearcoatRoughness: 0.08,
      reflectivity: 0.5,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const waveguideMaterial = trackMat(
    new THREE.MeshBasicMaterial({
      map: hudTexture,
      transparent: true,
      blending: THREE.NormalBlending,
      depthWrite: false,
      opacity: 0.98,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );

  const ledMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x16381a,
      emissive: 0x3cfa44,
      emissiveIntensity: 0.08,
      roughness: 0.2,
      metalness: 0.1,
      toneMapped: false,
    }),
  );

  const bridgeMesh = new THREE.Mesh(trackGeo(createBrowBridgeGeometry()), frameMaterial);
  bridgeMesh.position.set(0, 0, -0.008);
  root.add(bridgeMesh);

  const waveguideGeo = trackGeo(new THREE.PlaneGeometry(1.04, 0.52));
  const hingeBarrelGeo = trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.105, 16));
  const hingeAccentGeo = trackGeo(new THREE.BoxGeometry(0.052, 0.042, 0.14));
  const templeAccentGeo = trackGeo(new THREE.BoxGeometry(0.012, 0.022, 0.54));
  const nosePadGeo = trackGeo(new THREE.SphereGeometry(1, 18, 14));
  const padMountGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.018, 0.016, 12));

  const sides: (-1 | 1)[] = [-1, 1];
  for (const side of sides) {
    const lensX = side * 0.82;

    const rimMesh = new THREE.Mesh(trackGeo(createLensRimGeometry(side)), frameMaterial);
    rimMesh.position.set(lensX, 0, 0);
    root.add(rimMesh);

    const lensMesh = new THREE.Mesh(trackGeo(createOpticalLensGeometry(side)), lensMaterial);
    lensMesh.position.set(lensX, 0, 0.002);
    lensMesh.renderOrder = 1;
    root.add(lensMesh);

    const hudPlane = new THREE.Mesh(waveguideGeo, waveguideMaterial);
    hudPlane.position.set(lensX, -0.006, 0.022);
    hudPlane.renderOrder = 2;
    root.add(hudPlane);

    const lugMesh = new THREE.Mesh(trackGeo(createEndpieceLugGeometry(side)), frameMaterial);
    root.add(lugMesh);

    const hingeBarrel = new THREE.Mesh(hingeBarrelGeo, titaniumMaterial);
    hingeBarrel.position.set(side * 1.595, 0.21, -0.082);
    root.add(hingeBarrel);

    const hingeAccent = new THREE.Mesh(hingeAccentGeo, titaniumMaterial);
    hingeAccent.position.set(side * 1.662, 0.21, -0.042);
    root.add(hingeAccent);

    const templeArm = new THREE.Mesh(trackGeo(createTempleArmGeometry(side)), frameMaterial);
    root.add(templeArm);

    const templeAccent = new THREE.Mesh(templeAccentGeo, titaniumMaterial);
    templeAccent.position.set(side * 1.71, 0.21, -0.45);
    templeAccent.rotation.y = side * -0.081;
    root.add(templeAccent);

    const wireCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.235, 0.028, -0.042),
      new THREE.Vector3(side * 0.215, -0.032, -0.14),
      new THREE.Vector3(side * 0.19, -0.118, -0.22),
    ]);
    const wireMesh = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(wireCurve, 18, 0.011, 8, false)),
      titaniumMaterial,
    );
    root.add(wireMesh);

    const padMount = new THREE.Mesh(padMountGeo, titaniumMaterial);
    padMount.position.set(side * 0.188, -0.122, -0.228);
    padMount.rotation.z = side * (Math.PI / 2 - 0.35);
    root.add(padMount);

    const nosePad = new THREE.Mesh(nosePadGeo, nosePadMaterial);
    nosePad.scale.set(0.028, 0.092, 0.052);
    nosePad.position.set(side * 0.175, -0.132, -0.244);
    nosePad.rotation.set(0.24, side * 0.42, -side * 0.18);
    root.add(nosePad);
  }

  const ledBezelGeo = trackGeo(new THREE.CylinderGeometry(0.026, 0.026, 0.012, 16));
  const ledBezel = new THREE.Mesh(ledBezelGeo, titaniumMaterial);
  ledBezel.position.set(-1.622, 0.21, -0.38);
  ledBezel.rotation.z = Math.PI / 2;
  root.add(ledBezel);

  const ledGeo = trackGeo(new THREE.SphereGeometry(0.019, 16, 12));
  const ledMesh = new THREE.Mesh(ledGeo, ledMaterial);
  ledMesh.scale.set(0.55, 1, 1.3);
  ledMesh.position.set(-1.614, 0.21, -0.38);
  root.add(ledMesh);

  const ledLight = new THREE.PointLight(0x3cfa44, 0, 0.65, 2);
  ledLight.position.set(-1.53, 0.21, -0.38);
  root.add(ledLight);

  root.position.set(0, 0.04, 0.65);

  const dispose = () => {
    for (const geometry of geometries) {
      geometry.dispose();
    }
    for (const material of materials) {
      material.dispose();
    }
  };

  return { root, ledMaterial, ledLight, dispose };
}

export function Glasses3DViewer({
  hud,
  isListening = false,
  audioLevel,
  viewMode,
  onToggleViewMode,
  onSimulateTap,
  onSimulateSwipe,
  className = '',
}: Glasses3DViewerProps) {
  const [internalViewMode, setInternalViewMode] = useState<'3d' | 'lens'>('3d');
  const [isDragging, setIsDragging] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const activeViewMode = viewMode ?? internalViewMode;
  const effectiveAudioLevel = clampUnit(audioLevel ?? hud.audioLevel ?? 0);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const directLensCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenHudCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hudTextureRef = useRef<THREE.CanvasTexture | null>(null);

  const activeViewModeRef = useRef<'3d' | 'lens'>(activeViewMode);
  const isListeningRef = useRef(isListening);
  const audioLevelRef = useRef(effectiveAudioLevel);
  const hudRef = useRef<GlassesHudState>(hud);
  hudRef.current = hud;

  const orbitRef = useRef({
    targetYaw: DEFAULT_YAW,
    targetPitch: DEFAULT_PITCH,
    currentYaw: DEFAULT_YAW,
    currentPitch: DEFAULT_PITCH,
    dragging: false,
    pointerId: -1,
    lastX: 0,
    lastY: 0,
    impulseYaw: 0,
    impulsePitch: 0,
  });

  const resizeTriggerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    activeViewModeRef.current = activeViewMode;
    if (activeViewMode === '3d') {
      resizeTriggerRef.current?.();
    }
  }, [activeViewMode]);

  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  useEffect(() => {
    audioLevelRef.current = effectiveAudioLevel;
  }, [effectiveAudioLevel]);

  const setViewMode = useCallback(
    (nextMode: '3d' | 'lens') => {
      if (viewMode === undefined) {
        setInternalViewMode(nextMode);
      }
      onToggleViewMode?.(nextMode);
    },
    [viewMode, onToggleViewMode],
  );

  const handleResetAngle = useCallback(() => {
    orbitRef.current.targetYaw = DEFAULT_YAW;
    orbitRef.current.targetPitch = DEFAULT_PITCH;
  }, []);

  const handleTapClick = useCallback(() => {
    orbitRef.current.impulseYaw = 0.032;
    onSimulateTap?.();
  }, [onSimulateTap]);

  const handleSwipeClick = useCallback(() => {
    orbitRef.current.impulsePitch = -0.036;
    onSimulateSwipe?.();
  }, [onSimulateSwipe]);

  useEffect(() => {
    const mergedHud: GlassesHudState = {
      ...hud,
      audioLevel: effectiveAudioLevel,
    };

    if (offscreenHudCanvasRef.current) {
      renderHudToCanvas(offscreenHudCanvasRef.current, mergedHud);
      if (hudTextureRef.current) {
        hudTextureRef.current.needsUpdate = true;
      }
    }

    if (directLensCanvasRef.current) {
      renderHudToCanvas(directLensCanvasRef.current, mergedHud);
    }
  }, [hud, effectiveAudioLevel, activeViewMode, webglUnavailable]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) {
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#F4F4F4');

    const envRenderTarget = createStudioEnvironment(renderer);
    scene.environment = envRenderTarget.texture;

    const camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.1, 40);
    camera.position.set(0, 0.16, 5.45);
    camera.lookAt(0, 0, 0);

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.6);
    keyLight.position.set(4.5, 5.5, 6.2);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xe8eef7, 1.8);
    rimLight.position.set(-4.8, 3.0, -5.0);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0xf5f7fa, 1.15);
    fillLight.position.set(-3.2, -1.2, 4.5);
    scene.add(fillLight);

    const hemiLight = new THREE.HemisphereLight(0xffffff, 0xdde1e7, 1.1);
    scene.add(hemiLight);

    const offscreenCanvas = document.createElement('canvas');
    offscreenCanvas.width = G2_HUD_WIDTH;
    offscreenCanvas.height = G2_HUD_HEIGHT;
    offscreenHudCanvasRef.current = offscreenCanvas;

    renderHudToCanvas(offscreenCanvas, {
      ...hudRef.current,
      audioLevel: audioLevelRef.current,
    });

    const hudTexture = new THREE.CanvasTexture(offscreenCanvas);
    hudTexture.colorSpace = THREE.SRGBColorSpace;
    hudTexture.minFilter = THREE.LinearFilter;
    hudTexture.magFilter = THREE.LinearFilter;
    hudTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    hudTexture.needsUpdate = true;
    hudTextureRef.current = hudTexture;

    const pivotGroup = new THREE.Group();
    const rig = buildEvenG2GlassesRig(hudTexture);
    pivotGroup.add(rig.root);
    scene.add(pivotGroup);

    const halfFovTan = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));

    const syncSize = () => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width <= 0 || height <= 0) {
        return;
      }

      const aspect = width / height;
      camera.aspect = aspect;
      const neededDistance = Math.max(4.85, 2.48 / (halfFovTan * aspect));
      camera.position.z = clamp(neededDistance + 0.65, 5.45, 13.5);
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };

    resizeTriggerRef.current = syncSize;
    syncSize();

    const resizeObserver = new ResizeObserver(() => {
      syncSize();
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    let idleBlend = 1;
    let smoothLed = 0.08;

    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      if (activeViewModeRef.current !== '3d') {
        return;
      }

      const orbit = orbitRef.current;
      const damp = 1 - Math.exp(-8.5 * dt);
      orbit.currentYaw += (orbit.targetYaw - orbit.currentYaw) * damp;
      orbit.currentPitch += (orbit.targetPitch - orbit.currentPitch) * damp;

      const impulseDecay = Math.exp(-12 * dt);
      orbit.impulseYaw *= impulseDecay;
      orbit.impulsePitch *= impulseDecay;

      const targetIdle = orbit.dragging ? 0 : 1;
      idleBlend += (targetIdle - idleBlend) * (1 - Math.exp(-4.5 * dt));

      const floatY = Math.sin(elapsed * 1.15) * 0.036 * idleBlend;
      const idleYaw = Math.sin(elapsed * 0.55) * 0.022 * idleBlend;
      const idlePitch = Math.cos(elapsed * 0.45) * 0.011 * idleBlend;

      pivotGroup.position.y = floatY;
      pivotGroup.rotation.y = orbit.currentYaw + idleYaw + orbit.impulseYaw;
      pivotGroup.rotation.x = orbit.currentPitch + idlePitch + orbit.impulsePitch;

      const listening = isListeningRef.current;
      const level = audioLevelRef.current;
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3.2);
      const targetLed = listening ? 0.55 + pulse * 0.25 + level * 1.65 : 0.08;
      smoothLed += (targetLed - smoothLed) * (1 - Math.exp(-10 * dt));

      rig.ledMaterial.emissiveIntensity = smoothLed;
      rig.ledLight.intensity = listening ? 0.14 + level * 0.34 : 0;

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      resizeTriggerRef.current = null;
      hudTextureRef.current = null;
      offscreenHudCanvasRef.current = null;

      rig.dispose();
      hudTexture.dispose();
      envRenderTarget.dispose();
      renderer.dispose();

      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return;
    }
    const orbit = orbitRef.current;
    orbit.dragging = true;
    orbit.pointerId = event.pointerId;
    orbit.lastX = event.clientX;
    orbit.lastY = event.clientY;
    setIsDragging(true);

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events without active pointer capture support.
    }
  }, []);

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const orbit = orbitRef.current;
    if (!orbit.dragging || orbit.pointerId !== event.pointerId) {
      return;
    }

    const dx = event.clientX - orbit.lastX;
    const dy = event.clientY - orbit.lastY;
    orbit.lastX = event.clientX;
    orbit.lastY = event.clientY;

    orbit.targetYaw = clamp(orbit.targetYaw + dx * DRAG_SENSITIVITY_X, -MAX_YAW, MAX_YAW);
    orbit.targetPitch = clamp(
      orbit.targetPitch + dy * DRAG_SENSITIVITY_Y,
      -MAX_PITCH,
      MAX_PITCH,
    );
  }, []);

  const endPointerDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const orbit = orbitRef.current;
    if (orbit.pointerId !== event.pointerId) {
      return;
    }
    orbit.dragging = false;
    orbit.pointerId = -1;
    setIsDragging(false);

    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore if capture was already released.
    }
  }, []);

  const showLensView = activeViewMode === 'lens' || webglUnavailable;

  return (
    <div
      className={`flex flex-col rounded-3xl border border-[#E5E7EB] bg-[#F4F4F4] text-[#171A20] overflow-hidden select-none ${className}`}
    >
      <div className="relative flex-1 min-h-[260px] sm:min-h-[360px] lg:min-h-[410px] bg-[#F4F4F4]">
        <div
          ref={mountRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endPointerDrag}
          onPointerCancel={endPointerDrag}
          onDoubleClick={handleResetAngle}
          aria-label="Interactive 3D Even Realities G2 glasses display"
          className={`absolute inset-0 touch-none ${
            showLensView ? 'hidden' : isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        />

        {!showLensView && (
          <div className="pointer-events-none absolute bottom-3 left-4 sm:bottom-4 sm:left-6 text-[11px] sm:text-xs text-[#5C5E62] tracking-normal">
            <span className="sm:hidden">Drag to rotate</span>
            <span className="hidden sm:inline">Drag to rotate. Double click to recenter.</span>
          </div>
        )}

        {showLensView && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-4 sm:p-8 bg-[#F4F4F4]">
            <canvas
              ref={directLensCanvasRef}
              width={G2_HUD_WIDTH}
              height={G2_HUD_HEIGHT}
              aria-label="Direct Even Realities G2 optical lens display"
              className="block w-full max-w-[576px] aspect-[2/1] rounded-2xl border border-[#D4D7DD] bg-[#07160A]"
            />
            <p className="mt-3 sm:mt-4 text-xs text-[#5C5E62] text-center">
              {webglUnavailable
                ? '3D view is unavailable in this browser. Showing direct 576 by 288 lens display.'
                : 'Native 576 by 288 monochrome optical waveguide display'}
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-6 sm:py-4 border-t border-[#E5E7EB] bg-white">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={webglUnavailable}
            onClick={() => setViewMode('3d')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full border transition-colors ${
              webglUnavailable
                ? 'cursor-not-allowed opacity-40 bg-[#F4F4F4] text-[#8E9095] border-transparent'
                : !showLensView
                  ? 'cursor-pointer bg-[#171A20] text-white border-[#171A20]'
                  : 'cursor-pointer bg-[#F4F4F4] text-[#171A20] border-transparent hover:bg-[#E8E9EC]'
            }`}
          >
            <HugeiconsIcon icon={GlassesIcon} size={15} strokeWidth={1.7} />
            <span>3D glasses</span>
          </button>

          <button
            type="button"
            onClick={() => setViewMode('lens')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full border transition-colors cursor-pointer ${
              showLensView
                ? 'bg-[#171A20] text-white border-[#171A20]'
                : 'bg-[#F4F4F4] text-[#171A20] border-transparent hover:bg-[#E8E9EC]'
            }`}
          >
            <HugeiconsIcon icon={ViewIcon} size={15} strokeWidth={1.7} />
            <span>Direct lens</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!showLensView && (
            <button
              type="button"
              onClick={handleResetAngle}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full border border-transparent bg-[#F4F4F4] text-[#171A20] hover:bg-[#E8E9EC] transition-colors cursor-pointer"
            >
              <HugeiconsIcon icon={RotateClockwiseIcon} size={15} strokeWidth={1.7} />
              <span>Reset angle</span>
            </button>
          )}

          {onSimulateTap && (
            <button
              type="button"
              onClick={handleTapClick}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full border border-transparent bg-[#F4F4F4] text-[#171A20] hover:bg-[#E8E9EC] transition-colors cursor-pointer"
            >
              <HugeiconsIcon icon={Tap01Icon} size={15} strokeWidth={1.7} />
              <span>Tap glasses</span>
            </button>
          )}

          {onSimulateSwipe && (
            <button
              type="button"
              onClick={handleSwipeClick}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full border border-transparent bg-[#F4F4F4] text-[#171A20] hover:bg-[#E8E9EC] transition-colors cursor-pointer"
            >
              <HugeiconsIcon icon={SwipeDown01Icon} size={15} strokeWidth={1.7} />
              <span>Swipe glasses</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
