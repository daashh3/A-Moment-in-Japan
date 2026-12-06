import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ── Core ──────────────────────────────────────────────────────────────
const nativeQuest = typeof __QUEST_APP__ !== 'undefined' && __QUEST_APP__;
const mount = nativeQuest ? document.body : document.querySelector('#experience');
const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(nativeQuest ? 1 : Math.min(devicePixelRatio, 2));
renderer.xr.enabled = true;
renderer.xr.cameraAutoUpdate = false;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFramebufferScaleFactor(0.9);
renderer.xr.setFoveation(0.5);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.setClearColor(0x9d86a8);
mount.append(renderer.domElement);
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x9d86a8, 15, 34);
const camera = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.05, 50);
camera.rotation.order = 'YXZ';
const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);
scene.add(new THREE.AmbientLight(0xf6e4ed, 0.54));
const sun = new THREE.DirectionalLight(0xffead8, 1.65);
sun.position.set(4, 8, 3);
scene.add(sun);
const names = ['Welcome', 'Lobby', 'Sakura', 'Anime', 'Kimono', 'Passport'];
const colors = [0xf3a7bf, 0x9299ee, 0xd9ae7d];
const visited = new Set();
const inspectedAnime = new Set();
let current = -1, world, targets = [], transition = null, elapsed = 0;
let foveation = true, cardState, ready = false;
const worlds = new Map();
const headPosition = new THREE.Vector3(), headQuaternion = new THREE.Quaternion();
const head = () => camera;

// Horizontal footprints keep walking and teleporting outside the display stands.
function makeWalkArea(index) {
  const hallSupports = [-4.5, 4.5].map(x => [x, -3.4, 0.15, 0.15]);
  const displays = [
    [[-0.78, -1.38, 2.60, 1.88]],
    [[0, -1.06, 4.59, 2.84], [-5.9, -6.15, 2.82, 2.0], [5.88, -4.12, 1.69, 1.12],
      [-1.74, -5.68, 0.63, 0.63], [0, -5.98, 0.63, 0.75], [1.74, -5.68, 0.63, 0.63]],
    [[0.55, -2.45, 2.18, 2.18], [2.94, -4.75, 0.67, 0.62], [3.7, -5.3, 0.38, 0.38],
      [-2.82, -1.72, 0.37, 0.37], [3.25, -2.02, 0.34, 0.34], [-2.46, -4.87, 0.37, 0.37]],
    [[-2.47, -2.16, 0.93, 0.93], [0, -2.46, 0.93, 1.12], [2.47, -2.16, 0.93, 0.93]],
    [[0.47, -1.85, 3.69, 2.45]],
    [[0, -1.65, 3.16, 2.16]]
  ][index];
  const courtyard = index === 2;
  const bounds = courtyard ? [-4.52, 4.52, -7.78, 6.65] : [-9.08, 9.08, -8.15, 7.65];
  const obstacles = courtyard ? displays : [...displays, ...hallSupports];
  function clearance(x, z) {
    let margin = Math.min(x - bounds[0], bounds[1] - x, z - bounds[2], bounds[3] - z);
    for (const [cx, cz, rx, rz] of obstacles) {
      const width = rx + 0.25, depth = rz + 0.25;
      const edge = (Math.hypot((x - cx) / width, (z - cz) / depth) - 1) * Math.min(width, depth);
      margin = Math.min(margin, edge);
    }
    return margin;
  }
  return {
    clearance,
    contains: (x, z) => clearance(x, z) >= 0,
    floor(z) { return courtyard && z >= 2.77 ? 0.112 : 0; },
    arrival: courtyard ? 3.95 : 4.05
  };
}

function thumbstick(source) {
  const pad = source?.gamepad;
  // Quest exposes the primary thumbstick in the WebXR standard mapping.
  const offset = pad?.mapping === 'xr-standard' ? 2 : 0;
  return pad?.axes.length >= offset + 2 ? [pad.axes[offset], pad.axes[offset + 1]] : [0, 0];
}

class VRNavigation {
  constructor() {
    this.localHead = new THREE.Vector3();
    this.viewer = new THREE.Vector3();
    this.aimPoint = new THREE.Vector3();
    this.aimOrigin = new THREE.Vector3();
    this.aimDirection = new THREE.Vector3();
    this.heading = new THREE.Vector3();
    this.orientation = new THREE.Quaternion();
    this.turn = 0;
    this.flash = 0;
    this.walking = false;
    this.aimMode = null;
    const trace = new THREE.BufferGeometry();
    trace.setAttribute('position', new THREE.BufferAttribute(new Float32Array(25 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.trace = new THREE.Line(trace, new THREE.LineBasicMaterial({ color: 0xffd7ad, transparent: true, opacity: 0.8 }));
    this.trace.frustumCulled = false;
    this.marker = new THREE.Mesh(new THREE.RingGeometry(0.19, 0.25, 32), new THREE.MeshBasicMaterial({
      color: 0xffd7ad, side: THREE.DoubleSide, toneMapped: false
    }));
    this.marker.rotation.x = -Math.PI / 2;
    this.cancel();
    scene.add(this.trace, this.marker);
  }
  enter(index) {
    this.area = makeWalkArea(index);
    this.arriving = true;
    this.tracked = false;
    this.turn = 0;
    this.flash = 0;
    this.walking = false;
    this.cancel();
  }
  cancel() {
    this.aimMode = null;
    this.trace.visible = this.marker.visible = false;
  }
  toggleTravel() {
    if (this.aimMode === 'panel') this.cancel();
    else this.aimMode = 'panel';
  }
  positionViewer(x, z) {
    this.viewer.copy(this.localHead).applyAxisAngle(THREE.Object3D.DEFAULT_UP, rig.rotation.y);
    rig.position.x = x - this.viewer.x;
    rig.position.z = z - this.viewer.z;
  }
  confirm() {
    if (!this.area || !this.tracked) { this.cancel(); return; }
    const valid = this.marker.visible;
    this.cancel();
    if (!valid) return;
    this.positionViewer(this.aimPoint.x, this.aimPoint.z);
    rig.position.y = this.area.floor(this.aimPoint.z);
    this.flash = 0.16;
    ui.recenter = true;
  }
  showAim(controller) {
    const origin = this.aimOrigin, direction = this.aimDirection;
    if (controller?.visible) {
      controller.getWorldPosition(origin);
      controller.getWorldQuaternion(this.orientation);
      direction.set(0, 0, -1).applyQuaternion(this.orientation);
    } else {
      origin.copy(this.localHead).applyAxisAngle(THREE.Object3D.DEFAULT_UP, rig.rotation.y).add(rig.position);
      direction.copy(this.heading);
    }
    const points = this.trace.geometry.attributes.position;
    let count = 1, hitFloor = false;
    points.setXYZ(0, origin.x, origin.y, origin.z);
    for (let i = 1; i < points.count; i++) {
      const t = i * 0.045;
      const x = origin.x + direction.x * 6.3 * t;
      const z = origin.z + direction.z * 6.3 * t;
      const y = origin.y + direction.y * 6.3 * t - 4.9 * t * t;
      const floor = this.area.floor(z);
      hitFloor = y <= floor;
      points.setXYZ(count++, x, hitFloor ? floor + 0.018 : y, z);
      if (hitFloor) {
        this.aimPoint.set(x, floor + 0.022, z);
        break;
      }
    }
    points.needsUpdate = true;
    this.trace.geometry.setDrawRange(0, count);
    this.trace.visible = true;
    this.marker.visible = hitFloor && this.area.contains(this.aimPoint.x, this.aimPoint.z)
      && Math.hypot(this.aimPoint.x - origin.x, this.aimPoint.z - origin.z) >= 0.65;
    this.trace.material.opacity = this.marker.visible ? 0.86 : 0.28;
    if (this.marker.visible) this.marker.position.copy(this.aimPoint);
  }
  update(dt, frame, rightController, holding) {
    this.flash = Math.max(0, this.flash - dt);
    this.walking = false;
    const session = renderer.xr.getSession();
    const space = renderer.xr.getReferenceSpace();
    const pose = frame && space && session?.visibilityState === 'visible' ? frame.getViewerPose(space) : null;
    this.tracked = !!pose;
    if (!pose || !this.area) {
      this.cancel();
      return;
    }
    const { position, orientation } = pose.transform;
    this.localHead.set(position.x, position.y, position.z);
    this.orientation.set(orientation.x, orientation.y, orientation.z, orientation.w);
    this.heading.set(0, 0, -1).applyQuaternion(this.orientation);
    if (this.arriving) {
      const facing = Math.hypot(this.heading.x, this.heading.z) > 0.05;
      rig.rotation.set(0, facing ? Math.atan2(this.heading.x, -this.heading.z) : 0, 0);
      this.positionViewer(0, this.area.arrival);
      rig.position.y = this.area.floor(this.area.arrival);
      this.arriving = false;
    }
    this.heading.applyAxisAngle(THREE.Object3D.DEFAULT_UP, rig.rotation.y);
    if (transition || holding) {
      this.cancel();
      return;
    }
    let left, right;
    for (const source of session.inputSources) {
      if (source.hand || !source.gamepad) continue;
      if (source.handedness === 'left') left = source;
      if (source.handedness === 'right') right = source;
    }
    const [turn, travel] = thumbstick(right);
    const aims = travel < -0.63 && Math.abs(travel) > Math.abs(turn);
    if (this.aimMode === 'stick' && (!right || !rightController?.visible)) this.cancel();
    else if (this.aimMode === 'stick' && !aims) {
      if (Math.abs(travel) < 0.28 && Math.abs(turn) < 0.4) this.confirm();
      else this.cancel();
      return;
    }
    if (!this.aimMode && aims) this.aimMode = 'stick';
    if (this.aimMode) {
      if (this.aimMode === 'stick' && !rightController?.visible) this.cancel();
      else this.showAim(rightController);
      return;
    }
    this.viewer.copy(this.localHead).applyAxisAngle(THREE.Object3D.DEFAULT_UP, rig.rotation.y).add(rig.position);
    if (Math.abs(turn) < 0.30) this.turn = 0;
    if (Math.abs(turn) > 0.72 && !this.turn) {
      this.turn = Math.sign(turn);
      const x = this.viewer.x, z = this.viewer.z;
      rig.rotation.y -= this.turn * Math.PI / 6;
      this.positionViewer(x, z);
      this.flash = 0.09;
      return;
    }
    const [strafe, forward] = thumbstick(left);
    const strength = Math.hypot(strafe, forward);
    if (strength <= 0.18) return;
    const heading = Math.hypot(this.heading.x, this.heading.z);
    const fx = heading > 0.05 ? this.heading.x / heading : -Math.sin(rig.rotation.y);
    const fz = heading > 0.05 ? this.heading.z / heading : -Math.cos(rig.rotation.y);
    const speed = 1.56 * Math.min(1, (strength - 0.18) / 0.82) * dt / strength;
    this.walk((-fz * strafe - fx * forward) * speed, (fx * strafe - fz * forward) * speed, dt);
  }
  walk(dx, dz, dt) {
    const x = this.viewer.x, z = this.viewer.z;
    const { clearance } = this.area;
    // Room-scale tracking can cross a footprint. Allow movement that leads out again.
    const limit = Math.min(0, clearance(x, z));
    let nextX = x + dx, nextZ = z + dz;
    if (clearance(nextX, nextZ) < limit) {
      // Retain the component parallel to the nearest edge so the visitor can skirt a stand.
      const nx = clearance(nextX + 0.015, nextZ) - clearance(nextX - 0.015, nextZ);
      const nz = clearance(nextX, nextZ + 0.015) - clearance(nextX, nextZ - 0.015);
      const length2 = nx * nx + nz * nz;
      const inward = length2 > 0.000001 ? Math.min(0, (dx * nx + dz * nz) / length2) : 0;
      nextX -= nx * inward;
      nextZ -= nz * inward;
      if (clearance(nextX, nextZ) < limit) {
        if (clearance(x, nextZ) >= limit) nextX = x;
        else if (clearance(nextX, z) >= limit) nextZ = z;
        else { nextX = x; nextZ = z; }
      }
    }
    this.walking = Math.hypot(nextX - x, nextZ - z) > 0.0005;
    this.positionViewer(nextX, nextZ);
    rig.position.y = THREE.MathUtils.damp(rig.position.y, this.area.floor(nextZ), 13, dt);
  }
}

const vrNavigation = new VRNavigation();

// ── Input ─────────────────────────────────────────────────────────────
function trackedHand(hand) {
  const digits = ['thumb', 'index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
  const paths = digits.map((digit, i) => {
    const segments = i === 0 ? ['metacarpal', 'phalanx-proximal', 'phalanx-distal', 'tip'] :
      ['metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'];
    return ['wrist', ...segments.map(segment => digit + '-' + segment)];
  });
  const model = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 9, 7),
    new THREE.MeshStandardMaterial({ color: 0xefbaa8, roughness: 0.88 }),
    25
  );
  model.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  model.frustumCulled = false;
  model.count = 0;
  hand.add(model);
  const piece = new THREE.Object3D();
  const along = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  return () => {
    let count = 0;
    if (hand.visible) for (const path of paths) {
      for (let i = 1; i < path.length; i++) {
        const a = hand.joints[path[i - 1]], b = hand.joints[path[i]];
        if (!a?.visible || !b?.visible) continue;
        along.subVectors(b.position, a.position);
        const radius = i === 1 ? 0.017 : i === 2 ? 0.012 : 0.0085;
        piece.position.copy(a.position).lerp(b.position, 0.5);
        piece.scale.set(radius, along.length() / 2 + radius * 0.76, radius);
        piece.quaternion.setFromUnitVectors(up, along.normalize());
        piece.updateMatrix();
        model.setMatrixAt(count++, piece.matrix);
      }
    }
    model.count = count;
    model.instanceMatrix.needsUpdate = count > 0;
  };
}
class InputManager extends EventTarget {
  constructor() {
    super();
    this.ray = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.pointerActive = false;
    this.desktopAimArmed = false;
    this.dragging = false;
    this.keys = new Set();
    this.dwell = true;
    this.focus = null;
    this.age = 0;
    this.fired = false;
    this.awaitingAim = false;
    this.arrivalDirection = null;
    this.controllers = [];
    this.hands = [];
    this.direction = new THREE.Vector3();
    this.origin = new THREE.Vector3();
    this.rotation = new THREE.Quaternion();
    this.pinchPosition = new THREE.Vector3();
    this.tipPosition = new THREE.Vector3();
    this.motion = new THREE.Vector3();
    this.orbitMode = true;
    this.orbitPivot = new THREE.Vector3(0, 1.62, -1.6);
    this.orbitCoords = new THREE.Spherical();
    this.orbitDelta = new THREE.Vector3();
    this.grabPlane = new THREE.Plane();
    this.grabPoint = new THREE.Vector3();
    this.held = null;
    if (!nativeQuest) this.installDesktopInput();
    for (let i = 0; i < 2; i++) {
      const controller = renderer.xr.getController(i);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -8)]), new THREE.LineBasicMaterial({ color: 0xf5bdd1, transparent: true, opacity: 0.6 }));
      controller.add(line);
      controller.userData.source = null;
      controller.addEventListener('connected', e => { controller.userData.source = e.data; });
      controller.addEventListener('disconnected', () => { this.release(controller); controller.userData.source = null; });
      controller.addEventListener('selectstart', () => {
        if (controller.userData.source?.hand || transition) return;
        if (vrNavigation.aimMode) { this.select(controller); return; }
        const hit = this.cast(controller);
        if (hit?.gesture) this.grab(controller, hit);
        else this.select(controller);
      });
      controller.addEventListener('selectend', () => this.release(controller));
      rig.add(controller);
      this.controllers.push(controller);
      const hand = renderer.xr.getHand(i);
      rig.add(hand);
      this.hands.push({ hand, controller, updateModel: trackedHand(hand), armed: false, pinching: false, touchId: null });
    }
  }
  installDesktopInput() {
    let drag = null;
    const contacts = new Map();
    let pinchOrbit = false;
    const endTouch = e => {
      if (e.pointerType !== 'touch') return false;
      contacts.delete(e.pointerId);
      const wasPinching = pinchOrbit;
      if (!contacts.size) pinchOrbit = false;
      return wasPinching;
    };
    const pointerAt = e => {
      const view = mount.getBoundingClientRect();
      const x = (e.clientX - view.left) / view.width * 2 - 1;
      const y = 1 - (e.clientY - view.top) / view.height * 2;
      if (!this.pointerActive || Math.hypot(x - this.pointer.x, y - this.pointer.y) > 0.007) this.desktopAimArmed = true;
      this.pointer.set(x, y);
      this.pointerActive = true;
    };
    renderer.domElement.addEventListener('contextmenu', e => e.preventDefault());
    renderer.domElement.addEventListener('wheel', e => {
      if (!this.orbitMode || renderer.xr.isPresenting) return;
      e.preventDefault();
      this.orbit(0, 0, THREE.MathUtils.clamp(e.deltaY * 0.004, -0.8, 0.8));
    }, { passive: false });
    renderer.domElement.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch') {
        contacts.set(e.pointerId, new THREE.Vector2(e.clientX, e.clientY));
        if (contacts.size > 1) {
          renderer.domElement.setPointerCapture(e.pointerId);
          this.release('pointer');
          drag = null;
          pinchOrbit = true;
          this.dragging = true;
          return;
        }
      }
      if (drag || ![0, 2].includes(e.button)) return;
      audio.unlock();
      pointerAt(e);
      const orbit = e.button === 2 || this.orbitMode;
      const hit = !orbit && !transition ? this.cast() : null;
      this.orbitDelta.set(0, 0, 0);
      if (hit?.gesture) this.grab('pointer', hit);
      drag = { x: e.clientX, y: e.clientY, distance: 0, orbit, pointerId: e.pointerId, hit };
      this.dragging = true;
      renderer.domElement.setPointerCapture(e.pointerId);
    });
    renderer.domElement.addEventListener('pointermove', e => {
      const contact = contacts.get(e.pointerId);
      if (contact && pinchOrbit) {
        const other = [...contacts.entries()].find(([id]) => id !== e.pointerId)?.[1];
        const previousDistance = other ? other.distanceTo(contact) : 0;
        const dx = e.clientX - contact.x, dy = e.clientY - contact.y;
        contact.set(e.clientX, e.clientY);
        if (other) this.orbit(dx * 0.5, dy * 0.5, (previousDistance - other.distanceTo(contact)) * 0.013);
        return;
      }
      contact?.set(e.clientX, e.clientY);
      if (drag && drag.pointerId !== e.pointerId) return;
      pointerAt(e);
      if (drag && !renderer.xr.isPresenting) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        drag.distance += Math.abs(dx) + Math.abs(dy);
        if (this.held?.owner === 'pointer') this.moveRayGrab('pointer');
        else if (drag.orbit && drag.distance > 5) this.orbit(dx, dy);
        else if (drag.distance > 5 && !drag.hit?.card) {
          camera.rotation.y -= dx * 0.003;
          camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x - dy * 0.003, -0.9, 0.9);
        }
        drag.x = e.clientX; drag.y = e.clientY;
      }
    });
    renderer.domElement.addEventListener('pointerup', e => {
      if (endTouch(e)) {
        if (!pinchOrbit) this.dragging = false;
        return;
      }
      if (drag?.pointerId !== e.pointerId) return;
      pointerAt(e);
      const held = this.held?.owner === 'pointer';
      if (held) {
        this.moveRayGrab('pointer');
        this.release('pointer');
      }
      if (e.button === 0 && drag.distance < 6) this.select();
      if (held || drag.distance >= 6) this.desktopAimArmed = false;
      drag = null;
      this.dragging = false;
    });
    const cancelPointer = e => {
      if (e && contacts.has(e.pointerId) && endTouch(e) && pinchOrbit) return;
      if (e && drag && e.pointerId !== drag.pointerId) return;
      this.release('pointer');
      drag = null;
      this.dragging = false;
    };
    renderer.domElement.addEventListener('pointercancel', cancelPointer);
    renderer.domElement.addEventListener('lostpointercapture', cancelPointer);
    renderer.domElement.addEventListener('pointerleave', () => {
      this.pointerActive = false;
      this.desktopAimArmed = false;
    });
    window.addEventListener('blur', () => { this.keys.clear(); contacts.clear(); pinchOrbit = false; cancelPointer(); this.release(); });
    window.addEventListener('keydown', e => {
      if (e.target.closest('select, input') || e.target.closest('button, a[href]') && ['Space', 'Enter'].includes(e.code)) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      if (e.repeat) return;
      audio.unlock();
      if (e.code === 'Enter' && current === 0 && cardState?.startMenu && !renderer.xr.isPresenting) {
        go(1);
        return;
      }
      if (e.code === 'Backquote' || e.key === 'D') document.querySelector('#dev').hidden = !document.querySelector('#dev').hidden;
      if (/^[1-6]$/.test(e.key)) go(Number(e.key) - 1);
      if (e.code === 'Escape') this.emit('back');
      if (e.code === 'KeyM') this.emit('mute');
      if (e.code === 'KeyO' && !renderer.xr.isPresenting) this.toggleOrbit();
      if (e.code === 'KeyR') this.centerView();
      if (e.code === 'Enter' || e.code === 'Space') this.select();
    });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
  }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  reset() { this.release(); this.focus = null; this.age = 0; this.fired = false; this.orbitDelta.set(0, 0, 0); this.orbitRadius = null; }
  toggleOrbit() { this.orbitMode = !this.orbitMode; this.orbitDelta.set(0, 0, 0); ui.draw(); }
  centerView() {
    if (!renderer.xr.isPresenting) {
      this.orbitDelta.set(0, 0, 0);
      this.orbitRadius = null;
      camera.position.set(0, 1.72, startZ + Math.max(0, 0.78 - camera.aspect) * 4);
      camera.rotation.set(0, 0, 0);
    }
    ui.recenter = true;
  }
  orbit(dx, dy, zoom = 0) {
    this.orbitDelta.x += dx * 0.0052;
    this.orbitDelta.y += dy * 0.0045;
    this.orbitDelta.z += zoom;
  }
  updateOrbit(dt) {
    if (this.orbitDelta.lengthSq() < 0.0000001) return;
    const step = 1 - Math.exp(-dt * 16);
    this.motion.subVectors(camera.position, this.orbitPivot);
    this.orbitCoords.setFromVector3(this.motion);
    const orbit = this.orbitCoords;
    orbit.theta -= this.orbitDelta.x * step;
    this.orbitRadius = THREE.MathUtils.clamp((this.orbitRadius ?? orbit.radius) + this.orbitDelta.z * step, 2.65, 12);
    const garden = current === 2;
    const headroom = (garden ? 6.3 : 4.13) - this.orbitPivot.y;
    const minPolar = Math.max(0.49, Math.acos(Math.min(1, headroom / this.orbitRadius)));
    orbit.phi = THREE.MathUtils.clamp(orbit.phi - this.orbitDelta.y * step, minPolar, 1.6);
    const xDir = Math.sin(orbit.phi) * Math.sin(orbit.theta);
    const zDir = Math.sin(orbit.phi) * Math.cos(orbit.theta);
    const sideLimit = ((garden ? 4.48 : 8.65) - Math.sign(xDir) * this.orbitPivot.x) / Math.max(0.001, Math.abs(xDir));
    const rearLimit = (this.orbitPivot.z - (garden ? -7.3 : -8.05)) / Math.max(0.001, -zDir);
    const frontLimit = (9.15 - this.orbitPivot.z) / Math.max(0.001, zDir);
    orbit.radius = Math.min(this.orbitRadius, sideLimit, rearLimit, frontLimit);
    this.orbitDelta.multiplyScalar(1 - step);
    camera.position.setFromSpherical(this.orbitCoords).add(this.orbitPivot);
    camera.lookAt(this.orbitPivot);
  }
  grab(owner, hit, physicalPoint) {
    if (this.held || !hit?.gesture || !hit.gesture.begin()) return false;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(headQuaternion);
    right.y = 0;
    right.normalize();
    const start = (physicalPoint || hit.point).clone();
    this.direction.set(0, 0, 1).applyQuaternion(headQuaternion);
    this.grabPlane.setFromNormalAndCoplanarPoint(this.direction, hit.point);
    this.held = { owner, gesture: hit.gesture, start, right, last: start.clone(), physical: !!physicalPoint };
    return true;
  }
  moveGrab(owner, point) {
    const hold = this.held;
    if (hold?.owner !== owner || !point) return;
    if (hold.physical && hold.last.distanceToSquared(point) > 0.09) { this.release(owner); return; }
    hold.last.copy(point);
    hold.gesture.move(this.motion.subVectors(point, hold.start).dot(hold.right));
  }
  moveRayGrab(owner, controller) {
    this.aim(controller);
    this.moveGrab(owner, this.ray.ray.intersectPlane(this.grabPlane, this.grabPoint));
  }
  release(owner) {
    if (!this.held || (owner != null && this.held.owner !== owner)) return;
    this.held.gesture.end();
    this.held = null;
    if (renderer.xr.isPresenting) {
      this.awaitingAim = true;
      this.arrivalDirection = null;
    }
  }
  pauseDwellUntilAimChanges() {
    this.reset();
    this.awaitingAim = renderer.xr.isPresenting;
    this.desktopAimArmed = false;
    this.arrivalDirection = null;
  }
  aim(controller) {
    if (controller) {
      controller.getWorldPosition(this.origin);
      controller.getWorldQuaternion(this.rotation);
      this.direction.set(0, 0, -1).applyQuaternion(this.rotation);
      this.ray.set(this.origin, this.direction);
    } else if (!renderer.xr.isPresenting && this.pointerActive) {
      this.ray.setFromCamera(this.pointer, camera);
    } else {
      head().getWorldPosition(this.origin);
      head().getWorldQuaternion(this.rotation);
      this.ray.set(this.origin, this.direction.set(0, 0, -1).applyQuaternion(this.rotation));
    }
  }
  cast(controller) {
    this.aim(controller);
    return this.intersect();
  }
  intersect() {
    const hits = this.ray.intersectObjects(renderer.xr.isPresenting ? [ui.mesh, ui.hud, ...targets] : targets, true);
    for (const hit of hits) {
      if (hit.object === ui.mesh || hit.object === ui.hud) {
        const button = ui.hit(hit.uv, hit.object === ui.hud);
        if (button) return { id: button.id, action: button.action, point: hit.point, card: true };
        return null;
      }
      let object = hit.object;
      let target;
      while (object) {
        if (!object.visible) { target = null; break; }
        if (!target && object.userData.action) target = object;
        object = object.parent;
      }
      if (target) return { id: target.userData.focusId || target.uuid, action: target.userData.action, point: hit.point, cue: target.userData.cue, gesture: target.userData.gesture };
    }
    return null;
  }
  select(controller) {
    if (transition || !ready) return;
    if (renderer.xr.isPresenting) {
      if (!vrNavigation.tracked || vrNavigation.aimMode === 'stick') return;
      if (vrNavigation.aimMode === 'panel') {
        if (this.cast(controller)?.id === 'hud-move') vrNavigation.cancel();
        else vrNavigation.confirm();
        return;
      }
    }
    const hit = this.cast(controller);
    if (hit) {
      this.focus = hit;
      this.fired = true;
      this.emit('select', hit);
    }
  }
  update(dt) {
    if (!renderer.xr.isPresenting) {
      this.updateOrbit(dt);
      const turning = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      const horizontal = Number(this.keys.has('ArrowRight')) - Number(this.keys.has('ArrowLeft'));
      const vertical = Number(this.keys.has('ArrowDown')) - Number(this.keys.has('ArrowUp'));
      if (turning && (horizontal || vertical)) {
        camera.rotation.y -= horizontal * dt * 1.16;
        camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x - vertical * dt * 1.16, -0.9, 0.9);
        this.pointerActive = false;
      }
      const x = Number(this.keys.has('KeyD')) - Number(this.keys.has('KeyA')) + (turning ? 0 : horizontal);
      const z = Number(this.keys.has('KeyS')) - Number(this.keys.has('KeyW')) + (turning ? 0 : vertical);
      this.motion.set(x, 0, z).normalize().applyAxisAngle(THREE.Object3D.DEFAULT_UP, camera.rotation.y);
      if (x || z) {
        this.orbitRadius = null;
        camera.position.addScaledVector(this.motion, dt * 1.5);
        camera.position.x = THREE.MathUtils.clamp(camera.position.x, -8.1, 8.1);
        camera.position.z = THREE.MathUtils.clamp(camera.position.z, -7.2, 8.7);
      }
    }
    for (const c of this.controllers) {
      const source = c.userData.source;
      c.children[0].visible = c.visible && !!source && !source.hand && !transition && !vrNavigation.aimMode;
      if (this.held?.owner === c) {
        if (c.visible && source) this.moveRayGrab(c, c);
        else this.release(c);
      }
      const board = !!source && !source.hand && source.gamepad?.buttons[5]?.pressed;
      if (board && !c.userData.board && !transition) {
        vrNavigation.cancel();
        this.pauseDwellUntilAimChanges();
        ui.recenter = true;
      }
      c.userData.board = board;
    }
    for (const h of this.hands) {
      h.updateModel();
      const thumb = h.hand.joints['thumb-tip'], index = h.hand.joints['index-finger-tip'];
      if (!h.hand.visible || !thumb?.visible || !index?.visible) {
        this.release(h);
        h.pinching = false;
        h.armed = false;
        h.touchId = null;
        continue;
      }
      const distance = thumb.getWorldPosition(this.pinchPosition).distanceTo(index.getWorldPosition(this.tipPosition));
      const nearby = !transition && !vrNavigation.aimMode && h.armed ? this.nearby(this.tipPosition) : null;
      this.pinchPosition.lerp(this.tipPosition, 0.5);
      if (distance > 0.04) {
        if (nearby && !nearby.gesture && nearby.id !== h.touchId && !h.pinching && !this.held) {
          this.emit('select', nearby);
          this.fired = true;
        }
        h.touchId = nearby?.id || null;
        h.armed = true;
        h.pinching = false;
        this.release(h);
      } else if (distance < 0.025 && !h.pinching && h.armed && !transition) {
        if (vrNavigation.aimMode === 'panel') vrNavigation.confirm();
        else if (!vrNavigation.aimMode) {
          const hit = nearby || (h.controller.visible ? this.cast(h.controller) : null) || this.cast();
          if (hit?.gesture) this.grab(h, hit, this.pinchPosition);
          else if (hit) {
            this.focus = hit;
            this.fired = true;
            this.emit('select', hit);
          }
        }
        h.pinching = true;
      }
      if (h.pinching) this.moveGrab(h, this.pinchPosition);
    }
    const moving = renderer.xr.isPresenting && (!vrNavigation.tracked || vrNavigation.walking || vrNavigation.aimMode || vrNavigation.flash > 0);
    const hit = transition || moving ? null : this.cast();
    if (!transition && !moving && this.awaitingAim) {
      this.arrivalDirection ??= this.ray.ray.direction.clone();
      if (this.arrivalDirection.dot(this.ray.ray.direction) < 0.99984 || !hit) {
        this.awaitingAim = false;
        this.arrivalDirection = null;
      }
    }
    if (hit?.id !== this.focus?.id) {
      this.focus = hit; this.age = 0; this.fired = false; this.emit('hover', hit);
    }
    const canDwell = !this.held && !hit?.gesture && (renderer.xr.isPresenting ? !this.awaitingAim :
      !this.orbitMode && this.pointerActive && this.desktopAimArmed && !this.dragging);
    if (hit && this.dwell && !this.fired && canDwell) {
      this.age += dt;
      if (this.age >= 1.4) {
        this.fired = true;
        this.emit('select', hit);
      }
    }
    ui.reticle.visible = !transition && !moving && (renderer.xr.isPresenting || !!hit && this.pointerActive);
    ui.reticle.position.copy(this.ray.ray.origin).addScaledVector(this.ray.ray.direction, hit ? Math.min(this.ray.ray.origin.distanceTo(hit.point) - 0.015, 5) : 2);
    ui.reticle.quaternion.copy(headQuaternion);
    ui.reticle.scale.setScalar(this.ray.ray.origin.distanceTo(ui.reticle.position) * 0.52);
    ui.ring.geometry.setDrawRange(0, Math.floor(Math.min(this.age / 1.4, 1) * 64) * 6);
    ui.ring.visible = !!hit && this.dwell && canDwell;
    renderer.domElement.style.cursor = this.held ? 'grabbing' : hit?.gesture || this.orbitMode ? 'grab' : hit ? 'pointer' : 'default';
    for (const c of this.controllers) {
      const ray = c.children[0];
      if (!ray.visible) continue;
      const end = this.cast(c)?.point;
      ray.scale.z = end ? this.origin.distanceTo(end) / 8 : 0.16;
      ray.material.opacity = end ? 0.48 : 0.19;
    }
  }
  nearby(point) {
    this.direction.set(0, 0, -1).applyQuaternion(headQuaternion);
    this.origin.copy(point).addScaledVector(this.direction, -0.04);
    this.ray.set(this.origin, this.direction);
    this.ray.far = 0.085;
  const hit = this.intersect();
    this.ray.far = Infinity;
    return hit;
  }
}

// ── UI ────────────────────────────────────────────────────────────────
const exhibitName = nativeQuest ? 'A Moment in Japan' : document.getElementById('exhibit-title').textContent.trim();
const exhibitCredit = nativeQuest ? '© 2026 daashh3' : document.getElementById('exhibit-credit').textContent.trim();

class CardUI {
  constructor() {
    const card = this.panel(1320, 440, 3.18, 1.06, 10);
    const hud = this.panel(770, 168, 1.79, 0.39, 11);
    this.mesh = card.mesh;
    this.hud = hud.mesh;
    this.card = card;
    this.cardHeight = card.canvas.height;
    this.dock = hud;
    this.buttons = [];
    this.hudButtons = [];
    this.anchorPosition = new THREE.Vector3();
    this.anchorQuaternion = new THREE.Quaternion();
    this.boardOffset = new THREE.Vector3();
    this.boardCorner = new THREE.Vector3();
    this.boardYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -0.36);
    this.anchorAngles = new THREE.Euler(0, 0, 0, 'YXZ');
    this.board = new THREE.Group();
    const timber = new THREE.MeshStandardMaterial({ color: 0x634859, roughness: 0.83 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xcfa86e, roughness: 0.42, metalness: 0.18 });
    for (const [position, size, material] of [
      [[0, 0, -0.026], [1.63, 0.85, 0.082], timber],
      [[0, 0.425, 0.005], [1.65, 0.026, 0.073], brass],
      [[0, -0.425, 0.005], [1.65, 0.026, 0.073], brass],
      [[0, -0.91, -0.061], [0.095, 1.02, 0.10], timber],
      [[0, -1.39, -0.035], [0.63, 0.078, 0.44], brass]
    ]) {
      const part = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
      part.position.set(...position);
      this.board.add(part);
    }
    this.board.visible = false;
    scene.add(this.board);
    this.recenter = true;
    this.reticle = new THREE.Group();
    const reticleMat = new THREE.MeshBasicMaterial({ color: 0xe3ecff, depthTest: false, toneMapped: false });
    for (let i = 0; i < 4; i++) {
      const arc = new THREE.Mesh(new THREE.RingGeometry(0.022, 0.0248, 12, 1, i * Math.PI / 2 + 0.17, 1.23), reticleMat);
      arc.renderOrder = 21;
      this.reticle.add(arc);
      const tick = new THREE.Mesh(new THREE.PlaneGeometry(0.0105, 0.0027), reticleMat);
      tick.position.set(Math.cos(i * Math.PI / 2) * 0.026, Math.sin(i * Math.PI / 2) * 0.026, 0);
      tick.rotation.z = i * Math.PI / 2;
      tick.renderOrder = 21;
      this.reticle.add(tick);
    }
    const center = new THREE.Mesh(new THREE.CircleGeometry(0.0034, 12), reticleMat);
    center.renderOrder = 21;
    this.reticle.add(center);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.031, 0.034, 64), reticleMat);
    this.ring.rotation.z = Math.PI / 2;
    this.ring.renderOrder = 21;
    this.reticle.add(this.ring);
    scene.add(this.reticle);
  }
  panel(w, h, width, height, order) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({
      map: texture, transparent: true, depthTest: true, depthWrite: false, toneMapped: false
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    mesh.renderOrder = order;
    scene.add(mesh);
    return { canvas, ctx: canvas.getContext('2d'), texture, mesh };
  }
  hit(uv, isHud) {
    const { canvas } = isHud ? this.dock : this.card;
    const buttons = isHud ? this.hudButtons : this.buttons;
    const x = uv.x * canvas.width, y = (1 - uv.y) * (isHud ? canvas.height : this.cardHeight);
    return buttons.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
  }
  background(panel, h = panel.canvas.height) {
    const c = panel.ctx, w = panel.canvas.width;
    c.clearRect(0, 0, w, panel.canvas.height);
    const gradient = c.createLinearGradient(0, 0, w * 0.92, h);
    gradient.addColorStop(0, '#362c3af9');
    gradient.addColorStop(0.65, '#45374af9');
    gradient.addColorStop(1, '#2d293cf8');
    c.fillStyle = gradient;
    c.beginPath();
    c.roundRect(6, 6, w - 12, h - 12, 32);
    c.fill();
    c.strokeStyle = '#eac199';
    c.lineWidth = 3;
    c.stroke();
    c.strokeStyle = '#ffdbde36';
    c.lineWidth = 1.6;
    c.beginPath();
    c.roundRect(13, 13, w - 26, h - 26, 25);
    c.stroke();
  }
  draw() {
    if (!cardState) return;
    if (!nativeQuest) drawDesktop();
    if (!renderer.xr.isPresenting) return;
    const compact = current >= 2;
    const panelHeight = compact ? 350 : 390;
    this.cardHeight = panelHeight;
    const textureFraction = panelHeight / this.card.canvas.height;
    this.card.texture.repeat.y = textureFraction;
    this.card.texture.offset.y = 1 - textureFraction;
    this.background(this.card, panelHeight);
    const c = this.card.ctx;
    const header = compact ? 42 : 57;
    const title = compact ? 103 : 133;
    flower(c, 57, header, 17, '#f4aac6');
    c.fillStyle = '#f6c8db';
    c.font = '600 24px system-ui';
    const label = current >= 2 && current <= 4 ? `0${current - 1}  /  ${names[current].toUpperCase()}` : names[current].toUpperCase();
    c.fillText(cardState.startMenu ? 'JAPANESE CULTURE EXHIBITION' : label, 90, header + 9);
    c.fillStyle = '#fff7ee';
    c.font = current === 0 ? '74px Georgia' : '55px Georgia';
    c.fillText(cardState.title, 46, title);
    c.font = '31px system-ui';
    c.fillStyle = '#fff1ed';
    wrap(c, cardState.body, 49, title + 49, 1218, 34);
    if (cardState.keepsake) {
      for (let i = 0; i < 3; i++) emblem(c, i, 1014 + i * 105, 85, 54);
    }
    this.buttons = [];
    const actions = cardState.actions || [];
    const width = Math.min(568, (1222 - (actions.length - 1) * 18) / actions.length);
    actions.forEach((a, i) => this.button(c, this.buttons, a.label, a.action, 48 + i * (width + 18), panelHeight - 99, width, 59, 'action-' + i, i === 0));
    c.save();
    c.fillStyle = '#efd7e6';
    c.font = '500 24px system-ui';
    c.textAlign = 'right';
    c.fillText(exhibitCredit, this.card.canvas.width - 48, panelHeight - 19);
    c.restore();
    this.card.texture.needsUpdate = true;
    this.drawHUD();
  }
  drawHUD() {
    this.background(this.dock);
    const c = this.dock.ctx;
    this.hudButtons = [];
    const xr = renderer.xr.isPresenting;
    const actions = [
      [current === 1 ? 'Menu' : 'Home', current === 0 ? () => go(1) : navigateBack, 'home'],
      [audio.muted ? 'Unmute' : 'Mute', () => input.emit('mute'), audio.muted ? 'muted' : 'audio'],
      ['Guide', () => instructions(), 'replay'],
      ['Board', () => input.centerView(), 'focus'],
      ['Move', () => vrNavigation.toggleTravel(), 'move']
    ];
    actions.forEach(([label, action, glyph], i) => {
      const x = 23 + i * 145;
      this.button(c, this.hudButtons, label, action, x, 21, 138, 100, i === 4 ? 'hud-move' : 'hud-' + i, i === 4 && xr, glyph);
    });
    for (let i = 0; i < 3; i++) {
      const done = visited.has(names[i + 2]);
      const x = 347 + i * 38;
      c.fillStyle = done ? ['#ffaeca', '#c5c7ff', '#ffd0a7'][i] : '#d4bad444';
      c.beginPath();
      c.arc(x, 143, 6.9, 0, Math.PI * 2);
      c.fill();
    }
    this.dock.texture.needsUpdate = true;
  }
  button(c, list, label, action, x, y, w, h, id, primary, glyph) {
    const active = input?.focus?.id === id;
    c.fillStyle = active ? '#805d7c' : primary ? '#754d68' : '#372f54';
    c.beginPath();
    c.roundRect(x, y, w, h, 16);
    c.fill();
    c.strokeStyle = active ? '#fff1fa' : primary ? '#f5b5cd' : '#cfb7e27a';
    c.lineWidth = active ? 3.6 : 1.8;
    c.stroke();
    c.fillStyle = '#fff7ee';
    c.font = glyph ? '600 23px system-ui' : '600 29px system-ui';
    c.textAlign = 'center';
    if (glyph) this.glyph(c, glyph, x + w / 2, y + 36);
    c.fillText(label, x + w / 2, glyph ? y + 84 : y + h / 2 + 10);
    c.textAlign = 'left';
    list.push({ x, y, w, h, id, action });
  }
  glyph(c, name, x, y) {
    c.save();
    c.translate(x, y);
    c.strokeStyle = c.fillStyle = '#f9e5f4';
    c.lineWidth = 3.2;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    if (name === 'home') {
      c.moveTo(-18, 0); c.lineTo(0, -15); c.lineTo(18, 0);
      c.moveTo(-13, -4); c.lineTo(-13, 14); c.lineTo(13, 14); c.lineTo(13, -4);
    } else if (name === 'audio' || name === 'muted') {
      c.moveTo(-19, -6); c.lineTo(-12, -6); c.lineTo(-3, -13); c.lineTo(-3, 13);
      c.lineTo(-12, 6); c.lineTo(-19, 6); c.closePath(); c.fill();
      c.beginPath();
      if (name === 'audio') {
        for (const r of [11, 19]) { c.moveTo(Math.cos(-0.74) * r, Math.sin(-0.74) * r); c.arc(0, 0, r, -0.74, 0.74); }
      } else {
        c.moveTo(4, -7); c.lineTo(18, 7); c.moveTo(18, -7); c.lineTo(4, 7);
      }
    } else if (name === 'orbit') {
      c.ellipse(0, 0, 19, 9, -0.45, 0.18, Math.PI * 1.82);
      c.moveTo(15, -13); c.lineTo(18, -6); c.lineTo(10, -6);
    } else if (name === 'replay') {
      c.arc(0, 0, 14, -0.3, Math.PI * 1.61);
      c.moveTo(4.75, -13.2); c.lineTo(14, -13.6); c.lineTo(11.2, -22);
    } else if (name === 'move') {
      c.ellipse(0, 9, 17, 6, 0, 0, Math.PI * 2);
      c.moveTo(-10, 7); c.quadraticCurveTo(-8, -19, 13, -11);
      c.moveTo(6, -16); c.lineTo(13, -11); c.lineTo(6, -7);
    } else {
      c.arc(0, 0, 13, 0, Math.PI * 2);
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2;
        c.moveTo(10 * Math.cos(a), 10 * Math.sin(a));
        c.lineTo(19 * Math.cos(a), 19 * Math.sin(a));
      }
    }
    c.stroke();
    c.restore();
  }
  placeBoard() {
    const preferred = current === 0 ? 0.79 : 1.02;
    const positions = [[preferred, -1.75], [-preferred, -1.75], [1.48, -0.88], [-1.48, -0.88],
      [1.46, -0.22], [-1.46, -0.22], [1.30, 0.8], [-1.30, 0.8]];
    const area = vrNavigation.area;
    for (const [x, z] of positions) {
      const yaw = Math.atan2(-x, -z);
      const halfWidth = 0.78;
      const clear = !area || [-1, 0, 1].every(edge => {
        this.boardCorner.set(x + edge * halfWidth * Math.cos(yaw), 0, z - edge * halfWidth * Math.sin(yaw))
          .applyQuaternion(this.anchorQuaternion).add(this.anchorPosition);
        return area.contains(this.boardCorner.x, this.boardCorner.z);
      });
      if (!clear) continue;
      this.boardOffset.set(x, -0.23, z);
      this.boardYaw.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
      return;
    }
    this.boardOffset.set(0.86, -0.23, -1.05);
    this.boardYaw.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, -0.55);
  }
  update() {
    head().getWorldPosition(headPosition);
    head().getWorldQuaternion(headQuaternion);
    const xr = renderer.xr.isPresenting;
    this.board.visible = this.mesh.visible = this.hud.visible = xr;
    if (!xr) return;
    if (this.recenter || (!vrNavigation.walking && !vrNavigation.aimMode && !input.held && this.anchorPosition.distanceToSquared(headPosition) > 9)) {
      this.anchorPosition.copy(headPosition);
      this.anchorQuaternion.copy(headQuaternion);
      this.anchorAngles.setFromQuaternion(headQuaternion);
      this.anchorAngles.x = this.anchorAngles.z = 0;
      this.anchorQuaternion.setFromEuler(this.anchorAngles);
      this.placeBoard();
      this.recenter = false;
    }
    const cardRatio = this.cardHeight / this.card.canvas.height;
    this.board.position.copy(this.boardOffset).applyQuaternion(this.anchorQuaternion).add(this.anchorPosition);
    this.board.quaternion.copy(this.anchorQuaternion).multiply(this.boardYaw);
    const floor = (vrNavigation.area?.floor(this.board.position.z) ?? 0) - this.board.position.y;
    const [, , , post, foot] = this.board.children;
    foot.position.y = floor + 0.039;
    post.position.y = (foot.position.y - 0.41) / 2;
    post.scale.y = Math.max(0.01, (-0.41 - foot.position.y) / 1.02);
    this.mesh.scale.set(0.47, 0.47 * cardRatio, 1);
    this.hud.scale.set(0.83, 0.56, 1);
    this.mesh.position.set(0, 0.147, 0.031);
    this.hud.position.set(0, -0.254, 0.031);
    for (const panel of [this.mesh, this.hud]) {
      panel.position.applyQuaternion(this.board.quaternion).add(this.board.position);
      panel.quaternion.copy(this.board.quaternion);
    }
  }
}
let input;
const ui = new CardUI();
const desktop = nativeQuest ? {} : Object.fromEntries(['orbit', 'music', 'mute', 'home', 'recenter', 'guide', 'exhibition-controls', 'exhibit-label', 'exhibit-title', 'exhibit-description', 'exhibit-actions', 'passport-stamps', 'vr']
  .map(id => [id, document.getElementById(id)]));
let desktopCard;
function drawDesktop() {
  desktop.orbit.textContent = input.orbitMode ? 'Orbit 360°' : 'Interact';
  desktop.orbit.setAttribute('aria-pressed', String(input.orbitMode));
  desktop.music.textContent = audio.musicMuted ? 'Play music' : 'Mute music';
  desktop.mute.textContent = audio.muted ? 'Unmute all' : 'Mute all';
  if (desktopCard === cardState) return;
  desktopCard = cardState;
  const startMenu = cardState.startMenu;
  document.body.dataset.screen = current === 0 ? (startMenu ? 'menu' : 'menu-details') : 'exhibit';
  const actions = desktop['exhibit-actions'];
  const updateFocus = actions.contains(document.activeElement) || (current === 0 && document.activeElement === desktop.home);
  desktop.home.textContent = current === 1 ? 'Main menu' : 'Lobby';
  desktop['exhibit-label'].textContent = current ? names[current] : 'Japanese culture exhibition';
  desktop['exhibit-title'].textContent = cardState.title;
  desktop['exhibit-description'].textContent = cardState.body;
  actions.replaceChildren(...cardState.actions.map(({ label, action }) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.addEventListener('click', () => {
      audio.unlock();
      audio.cue('select');
      action();
    });
    return button;
  }));
  const vrControls = startMenu && !renderer.xr.isPresenting ? actions : desktop['exhibition-controls'];
  vrControls.append(desktop.vr);
  if (updateFocus) desktop['exhibit-title'].focus({ preventScroll: true });
  desktop['passport-stamps'].textContent = current > 0 ? `${visited.size} / 3 passport stamps` : '';
  desktop['passport-stamps'].hidden = current === 0;
}

// ── Audio ─────────────────────────────────────────────────────────────
const soundBeds = [
  [0.009, 380], [0.010, 500], [0.021, 820], [0.008, 460], [0.008, 340], [0.010, 440]
];
const musicLevel = 0.52;

function renderMusic() {
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Offline) return null;
  const rate = 24000;
  const beat = 1.24;
  const backing = new Offline(2, Math.ceil(64 * beat * rate), rate);
  const pluck = backing.createPeriodicWave(new Float32Array(5), new Float32Array([0, 1, 0.18, 0.055, 0.013]));
  const warmth = backing.createBiquadFilter();
  warmth.type = 'lowpass';
  warmth.frequency.value = 1140;
  warmth.Q.value = -3;
  warmth.connect(backing.destination);
  const delay = backing.createDelay(0.40);
  const reflection = backing.createGain();
  delay.delayTime.value = 0.24;
  reflection.gain.value = 0.14;
  delay.connect(reflection).connect(warmth);
  const melody = [
    [62, 67], [69], [67, 63], [62],
    [55, 62], [63], [67, 69], [67],
    [58, 63], [62], [55, 57], [62],
    [63, 67], [69], [63, 62], [50]
  ];
  // Low plucked notes and a breath-like voice in D, E-flat, G, A and B-flat.
  const note = (pitch, time, length, level, breath = false) => {
    const oscillator = backing.createOscillator();
    const gain = backing.createGain();
    const frequency = 440 * 2 ** ((pitch - 69) / 12);
    oscillator.frequency.setValueAtTime(frequency, time);
    if (!breath) oscillator.setPeriodicWave(pluck);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(level, time + (breath ? 0.68 : 0.075));
    gain.gain.exponentialRampToValueAtTime(level * 0.31, time + length * 0.58);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + length);
    oscillator.connect(gain);
    gain.connect(warmth);
    gain.connect(delay);
    oscillator.start(time);
    oscillator.stop(time + length);
  };
  melody.forEach((phrase, bar) => {
    const at = bar * 4 * beat + 0.48;
    if (bar % 4 === 0) note([50, 43, 46, 50][bar / 4], at, 3.8, 0.034, true);
    phrase.forEach((pitch, i) => note(pitch, at + (i ? 1.88 : 0.22) * beat, 2.15, i ? 0.057 : 0.072));
    if ([3, 7, 11].includes(bar)) note(phrase[0] - 12, at + 1.28, 2.64, 0.024, true);
  });
  return backing.startRendering();
}

class AudioManager {
  constructor() {
    this.muted = false;
    this.musicMuted = false;
    this.lastCue = -1;
  }
  unlock() {
    try {
      if (!this.context) {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) return;
        this.initialize(new Context());
      }
      if (['suspended', 'interrupted'].includes(this.context.state) && !this.resuming) {
        this.resuming = this.context.resume().then(() => {
          if (this.pendingCue) this.cue(this.pendingCue);
        }).catch(() => {}).finally(() => {
          this.pendingCue = null;
          this.resuming = null;
        });
      }
    } catch { /* The exhibition remains playable when audio is unavailable. */ }
  }
  initialize(context) {
    this.context = context;
    this.master = context.createGain();
    this.master.gain.value = this.muted ? 0 : 0.68;
    this.master.connect(context.destination);
    this.music = context.createGain();
    this.music.gain.value = 0;
    this.music.connect(this.master);
    if (nativeQuest) {
      this.packaged = new Map();
      for (const name of ['music', 'wind', 'select', 'portal', 'petals', 'cloth', 'exhibit', 'stamp']) {
        this.loadPackagedSound(name).catch(error => console.warn('Audio unavailable for ' + name, error));
      }
      return;
    }
    renderMusic()?.then(buffer => {
      const score = context.createBufferSource();
      score.buffer = buffer;
      score.loop = true;
      score.connect(this.music);
      score.start();
      this.music.gain.setTargetAtTime(this.musicMuted ? 0 : musicLevel, context.currentTime, 1.0);
    }).catch(error => console.warn('Music unavailable.', error));
    this.noise = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
    const wave = this.noise.getChannelData(0);
    let smoothed = 0;
    for (let i = 0; i < wave.length; i++) {
      const white = Math.random() * 2 - 1;
      smoothed = smoothed * 0.83 + white * 0.17;
      const taper = Math.min(1, i / 384, (wave.length - 1 - i) / 384);
      wave[i] = (white * 0.45 + smoothed * 0.55) * taper;
    }
    const wind = context.createBufferSource();
    wind.buffer = this.noise;
    wind.loop = true;
    this.windFilter = context.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.wind = context.createGain();
    this.wind.gain.value = 0;
    wind.connect(this.windFilter).connect(this.wind).connect(this.master);
    wind.start();
    const sway = context.createOscillator();
    const swayDepth = context.createGain();
    sway.frequency.value = 0.17;
    swayDepth.gain.value = 0.002;
    sway.connect(swayDepth).connect(this.wind.gain);
    sway.start();
    this.ambient(current);
  }
  async loadPackagedSound(name) {
    const response = await fetch('./audio/' + name + '.wav');
    if (!response.ok) throw new Error('Sound file missing');
    const buffer = await this.context.decodeAudioData(await response.arrayBuffer());
    this.packaged.set(name, buffer);
    if (name === 'music') {
      this.playPackaged(buffer, this.music, true);
      this.music.gain.value = this.musicMuted ? 0 : musicLevel;
    }
    if (name === 'wind') {
      this.wind = this.context.createGain();
      this.wind.gain.value = 0;
      this.wind.connect(this.master);
      this.playPackaged(buffer, this.wind, true);
      this.ambient(current);
    }
  }
  playPackaged(buffer, output, loop = false) {
    const playback = this.context.createBufferSource();
    playback.buffer = buffer;
    playback.loop = loop;
    playback.connect(output);
    playback.start();
  }
  ambient(index) {
    if (!this.context || !this.wind) return;
    const [wind, filter] = soundBeds[index] || soundBeds[0];
    if (nativeQuest) { this.wind.gain.value = wind; return; }
    const now = this.context.currentTime;
    this.wind.gain.setTargetAtTime(wind, now, 0.5);
    this.windFilter.frequency.setTargetAtTime(filter, now, 0.5);
  }
  tone(frequency, time, level, length, end = frequency) {
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + length);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(level, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + length);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(time);
    oscillator.stop(time + length + 0.015);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  }
  brush(time, center, length, level) {
    const noise = this.context.createBufferSource();
    noise.buffer = this.noise;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(center, time);
    filter.frequency.exponentialRampToValueAtTime(center * 0.57, time + length);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(level, time + length * 0.24);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + length);
    noise.connect(filter).connect(gain).connect(this.master);
    noise.start(time, 0.35, length + 0.015);
    noise.onended = () => { noise.disconnect(); filter.disconnect(); gain.disconnect(); };
  }
  cue(name) {
    if (this.muted) return;
    if (this.context?.state !== 'running') {
      if (this.resuming) this.pendingCue = name;
      return;
    }
    const t = this.context.currentTime;
    if (name === 'select' && t - this.lastCue < 0.10) return;
    this.lastCue = t;
    if (nativeQuest) {
      const buffer = this.packaged?.get(name);
      if (buffer) this.playPackaged(buffer, this.master);
      return;
    }
    if (name === 'portal') {
      this.brush(t, 635, 0.76, 0.064);
      this.tone(293.66, t + 0.12, 0.027, 0.58);
      this.tone(440, t + 0.23, 0.016, 0.47);
    } else if (name === 'petals') {
      this.brush(t, 1160, 0.8, 0.08);
      this.tone(587.33, t + 0.08, 0.033, 0.42);
      this.tone(880, t + 0.20, 0.022, 0.44);
    } else if (name === 'cloth') {
      this.brush(t, 890, 0.32, 0.063);
      this.tone(392, t + 0.02, 0.020, 0.24);
    } else if (name === 'exhibit') {
      this.tone(440, t, 0.026, 0.25);
      this.tone(587.33, t + 0.08, 0.012, 0.35);
    } else if (name === 'stamp') {
      [293.66, 392, 440].forEach((note, i) => this.tone(note, t + i * 0.10, 0.037, 0.55));
    } else {
      this.brush(t, 740, 0.08, 0.030);
      this.tone(392, t + 0.007, 0.023, 0.15, 355);
    }
  }
  toggle() {
    this.muted = !this.muted;
    if (nativeQuest && this.master) this.master.gain.value = this.muted ? 0 : 0.68;
    else if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.68, this.context.currentTime, 0.055);
    if (!this.muted) this.cue('select');
    ui.draw();
  }
  toggleMusic() {
    this.musicMuted = !this.musicMuted;
    if (nativeQuest && this.music) this.music.gain.value = this.musicMuted ? 0 : musicLevel;
    else if (this.music) this.music.gain.setTargetAtTime(this.musicMuted ? 0 : musicLevel, this.context.currentTime, 0.25);
    ui.draw();
  }
}
const audio = new AudioManager();
input = new InputManager();
input.addEventListener('select', e => {
  const hit = e.detail;
  if (hit.cue !== 'portal') audio.cue(hit.cue || 'select');
  if (!hit.card) startPulse(hit.point);
  hit.action();
});
input.addEventListener('back', navigateBack);
input.addEventListener('mute', () => audio.toggle());
input.addEventListener('hover', () => ui.draw());
if (!nativeQuest) for (const [name, action] of Object.entries({
  orbit: () => input.toggleOrbit(), music: () => audio.toggleMusic(), mute: () => audio.toggle(),
  home: navigateBack, recenter: () => input.centerView(), guide: instructions
})) {
  desktop[name].addEventListener('click', () => { audio.unlock(); audio.cue('select'); action(); });
}

// ── Scenes ────────────────────────────────────────────────────────────
const softLight = new THREE.HemisphereLight(0xf9f2ff, 0xc0aac3, 1.95);
const paper = 0xf0c7ad;
const assets = {};
const up = new THREE.Vector3(0, 1, 0);
const pose = new THREE.Object3D();
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const round = new THREE.SphereGeometry(1, 16, 11);
const petalShape = new THREE.SphereGeometry(1, 6, 4);
const outline = new THREE.Color();
const startZ = 6.5;

function surface(size, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  paint(canvas.getContext('2d'), size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return texture;
}
function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
function standard(color, options = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.78, ...options });
}
function solid(color) {
  return new THREE.MeshBasicMaterial({ color, toneMapped: false });
}
function place(parent, geometry, material, x, y, z, sx = 1, sy = 1, sz = 1) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  object.scale.set(sx, sy, sz);
  parent.add(object);
  return object;
}
function box(parent, mat, x, y, z, w, h, d) {
  return place(parent, unitBox, mat, x, y, z, w, h, d);
}
function ball(parent, mat, x, y, z, w, h, d) {
  return place(parent, round, mat, x, y, z, w, h, d);
}
function wood() {
  return assets.wood ??= surface(512, (c, n) => {
    const rng = random(27);
    for (let row = 0; row < 16; row++) {
      const y = row * 32;
      const hue = 11 + rng() * 9;
      c.fillStyle = 'hsl(' + hue + ' 26% ' + (52 + rng() * 6) + '%)';
      c.fillRect(0, y, n, 32);
      for (let i = 0; i < 28; i++) {
        const py = y + rng() * 32;
        c.strokeStyle = i % 2 ? '#693f4324' : '#ffd3be36';
        c.lineWidth = rng() * 1.35 + 0.4;
        c.beginPath();
        c.moveTo(0, py);
        c.bezierCurveTo(120, py - 3, 280, py + 3, n, py);
        c.stroke();
      }
      c.fillStyle = '#582e2c5c';
      c.fillRect(0, y, n, 1.2);
      c.fillRect((row * 137) % n, y, 1.7, 32);
      c.fillStyle = '#ffd3b256';
      c.fillRect(0, y + 1.2, n, 1);
    }
  });
}
function floorWood() {
  if (!assets.floorWood) {
    assets.floorWood = wood().clone();
    assets.floorWood.wrapS = assets.floorWood.wrapT = THREE.RepeatWrapping;
    assets.floorWood.repeat.set(3, 2);
  }
  return assets.floorWood;
}
function radialTexture() {
  return assets.radial ??= surface(128, (c, n) => {
    const fill = c.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    fill.addColorStop(0, '#ffffffd9');
    fill.addColorStop(0.38, '#ffffff68');
    fill.addColorStop(1, '#ffffff00');
    c.fillStyle = fill;
    c.fillRect(0, 0, n, n);
  });
}
function pool(parent, x, y, z, w, d, color, opacity) {
  const mat = new THREE.MeshBasicMaterial({
    map: radialTexture(), color, transparent: true, opacity, depthWrite: false, polygonOffset: true,
    polygonOffsetFactor: -2, toneMapped: false
  });
  const patch = place(parent, new THREE.PlaneGeometry(w, d), mat, x, y, z);
  patch.rotation.x = -Math.PI / 2;
  patch.raycast = () => {};
  return patch;
}
function aura(parent, x, y, z, w, h, color, opacity) {
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: radialTexture(), color, opacity, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false
  }));
  glow.position.set(x, y, z);
  glow.scale.set(w, h, 1);
  glow.raycast = () => {};
  parent.add(glow);
}
function arch(parent, x, y, z, radius, shoulder, color, filled = true) {
  const frame = new THREE.Group();
  frame.position.set(x, y, z);
  parent.add(frame);
  for (const [r, depth, width, tint] of [[radius + 0.075, 0, 0.029, 0xe1eaff], [radius - 0.035, 0.018, 0.022, color]]) {
    const path = new THREE.CurvePath();
    const points = [new THREE.Vector3(-r, 0.035, depth)];
    for (let i = 0; i <= 40; i++) {
      const a = Math.PI * (1 - i / 40);
      points.push(new THREE.Vector3(Math.cos(a) * r, shoulder + Math.sin(a) * r, depth));
    }
    points.push(new THREE.Vector3(r, 0.035, depth));
    for (let i = 1; i < points.length; i++) path.add(new THREE.LineCurve3(points[i - 1], points[i]));
    place(frame, new THREE.TubeGeometry(path, points.length - 1, width, 8, false), solid(tint), 0, 0, 0);
  }
  if (filled) {
    const shape = new THREE.Shape();
    shape.moveTo(-radius, 0);
    shape.lineTo(-radius, shoulder);
    shape.absarc(0, shoulder, radius, Math.PI, 0, true);
    shape.lineTo(radius, 0);
    shape.closePath();
    place(frame, new THREE.ShapeGeometry(shape, 32), new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide, toneMapped: false
    }), 0, 0, -0.02);
  }
  for (const side of [-1, 1]) pool(frame, side * radius, 0.014, 0.52, 0.48, 2.5, color, 0.32);
  return frame;
}
function stage(parent, x, top, z, radius, depth = 1) {
  const maple = standard(0xf6dbcd, { map: wood() });
  const edge = standard(0xc6a1a3, { map: wood() });
  place(parent, new THREE.CylinderGeometry(radius, radius + 0.06, 0.22, 80), [edge, maple, edge], x, top - 0.11, z, 1, 1, depth);
  const band = place(parent, new THREE.TorusGeometry(radius + 0.061, 0.019, 8, 96), solid(0xffbda8), x, top - 0.19, z, 1, depth, 1);
  band.rotation.x = -Math.PI / 2;
  const inlay = place(parent, new THREE.TorusGeometry(radius * 0.91, 0.009, 6, 96), solid(0xffe1bb), x, top + 0.006, z, 1, depth, 1);
  inlay.rotation.x = -Math.PI / 2;
  pool(parent, x, 0.015, z, radius * 2.9, radius * depth * 2.7, 0xffad91, 0.43);
}
function lantern(parent, x, y, z, scale, ceiling) {
  const rim = standard(0x9b5b3e);
  const profile = [[0.19, -0.39], [0.29, -0.36], [0.38, -0.25], [0.42, 0], [0.38, 0.25], [0.29, 0.36], [0.19, 0.4]];
  const shell = place(parent, new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(...p)), 24), solid(0xffe2aa), x, y, z, scale, scale, scale);
  const ribs = [];
  for (let i = 0; i < 15; i++) {
    const py = -0.35 + i * 0.05;
    const band = profile.findIndex(([, height]) => height >= py);
    const [a, b] = [profile[band - 1], profile[band]];
    const r = THREE.MathUtils.lerp(a[0], b[0], (py - a[1]) / (b[1] - a[1])) + 0.004;
    for (let j = 0; j < 24; j++) {
      for (const k of [j, j + 1]) ribs.push(Math.sin(k * Math.PI / 12) * r, py, Math.cos(k * Math.PI / 12) * r);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(ribs, 3));
  shell.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0xffac82, opacity: 0.44, transparent: true })));
  for (const side of [-1, 1]) place(parent, new THREE.CylinderGeometry(0.21, 0.21, 0.09, 16), rim, x, y + side * 0.4 * scale, z, scale, scale, scale);
  box(parent, rim, x, (y + 0.4 * scale + ceiling) / 2, z, 0.018, Math.max(0.02, ceiling - y - 0.4 * scale), 0.018);
  aura(parent, x, y, z, 2.3 * scale, 2.15 * scale, 0xffa469, 0.4);
}
function shoji(parent, material, x, y, z, w, h, angle = 0) {
  const screen = new THREE.Group();
  screen.position.set(x, y, z);
  screen.rotation.y = angle;
  parent.add(screen);
  box(screen, standard(paper), 0, 0, 0, w, h, 0.075);
  for (let i = 0; i <= 4; i++) box(screen, material, (i / 4 - 0.5) * w, 0, 0.053, i % 4 ? 0.045 : 0.09, h, 0.07);
  for (let j = 0; j <= 6; j++) box(screen, material, 0, (j / 6 - 0.5) * h, 0.054, w, j % 6 ? 0.047 : 0.09, 0.07);
}
function hall(parent, index) {
  const beam = standard(0xb9a0a3, { map: wood() });
  const floor = standard(0xf3dfdb, { map: floorWood(), roughness: 0.62 });
  const wall = standard(index === 4 ? 0xd5a59d : 0xaba0b9);
  box(parent, floor, 0, -0.11, -1.7, 23, 0.22, 21);
  box(parent, standard(0xb9afc3, { emissive: 0x7e718d, emissiveIntensity: 0.42 }), 0, 4.65, -2, 23, 0.22, 16);
  box(parent, wall, 0, 2.3, -8.7, 22, 4.6, 0.2);
  for (const x of [-9.5, 9.5]) box(parent, wall, x, 2.3, -2.6, 0.2, 4.6, 12);
  for (let x = -9; x <= 9; x += 1.8) box(parent, beam, x, 4.54, -2.5, 0.14, 0.2, 13);
  for (const z of [-8.5, -5.4, -1.8, 1.65, 4.8]) box(parent, beam, 0, 4.38, z, 19, 0.28, 0.22);
  for (const x of [-9, -4.5, 4.5, 9]) {
    box(parent, beam, x, 2.27, -8.5, 0.24, 4.54, 0.22);
    box(parent, beam, x, 2.27, -3.4, 0.23, 4.54, 0.22);
  }
  for (const x of [-7.3, 7.3]) shoji(parent, beam, x, 1.76, -8.48, 3.1, 3.5);
  const lamps = [[-3.4, 3.7, -1.4, 0.78], [3.4, 3.74, -1.4, 0.78], [-6.5, 3.69, -5.1, 0.65], [6.5, 3.69, -5.1, 0.65]];
  if (index !== 3 && index !== 4) lamps.push([0, 3.7, -3.4, 0.9]);
  for (const [x, y, z, scale] of lamps) {
    lantern(parent, x, y, z, scale, 4.45);
    pool(parent, x, 0.012, z + 0.2, 4.2, 5.6, 0xffc08a, 0.37);
    pool(parent, x, 0.013, z + 0.68, 0.76, 3.4, 0xffd1a7, 0.28);
  }
  pool(parent, 0, 2.7, -8.57, 8, 5.4, 0xffd9d5, 0.6).rotation.x = 0;
  pool(parent, -5.9, 0.016, 0.8, 7, 4.5, 0xffd3aa, 0.46);
  for (const side of [-1, 1]) pool(parent, side * 4.45, 0.018, -3.1, 1.13, 3.65, 0x504052, 0.42);
  return beam;
}

function flower(c, x, y, r, color, center = '#ffd696') {
  c.save();
  c.translate(x, y);
  c.fillStyle = color;
  for (let i = 0; i < 5; i++) {
    c.rotate(2 * Math.PI / 5);
    c.beginPath();
    c.ellipse(0, -r * 0.52, r * 0.4, r * 0.54, 0, 0, Math.PI * 2);
    c.fill();
  }
  c.fillStyle = center;
  c.beginPath();
  c.arc(0, 0, r * 0.17, 0, 2 * Math.PI);
  c.fill();
  c.restore();
}
function emblem(c, i, x, y, size, stamped = true) {
  c.save();
  c.translate(x, y);
  c.scale(size / 100, size / 100);
  const ink = stamped ? ['#f6aec8', '#d1d2ff', '#ffd5ad'][i] : '#b8a6be';
  c.fillStyle = ink;
  c.strokeStyle = ink;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (i === 0) {
    c.strokeStyle = stamped ? '#d89aad' : ink;
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(-17, 39); c.quadraticCurveTo(8, 28, 1, 1); c.lineTo(-19, -18);
    c.moveTo(2, 17); c.lineTo(23, -11); c.stroke();
    for (const [px, py, r] of [[0, -25, 17], [-27, -10, 14], [24, -12, 15], [-14, -32, 10], [12, -2, 10]]) flower(c, px, py, r, ink);
  } else if (i === 1) {
    c.beginPath();
    c.moveTo(-33, 39); c.quadraticCurveTo(-29, 17, -9, 10); c.lineTo(-8, 4);
    c.quadraticCurveTo(-30, -1, -28, -23); c.quadraticCurveTo(-22, -48, 7, -42);
    c.quadraticCurveTo(31, -40, 31, -20); c.quadraticCurveTo(47, -22, 40, 8);
    c.lineTo(49, 26); c.quadraticCurveTo(36, 25, 25, 9); c.lineTo(15, 12);
    c.quadraticCurveTo(30, 20, 37, 39); c.closePath(); c.fill();
  } else {
    c.beginPath();
    c.moveTo(-17, -37); c.lineTo(-33, -30); c.lineTo(-47, 4); c.lineTo(-23, 16);
    c.lineTo(-19, 41); c.lineTo(19, 41); c.lineTo(23, 16); c.lineTo(47, 4);
    c.lineTo(33, -30); c.lineTo(17, -37); c.lineTo(0, -22); c.closePath(); c.fill();
    c.strokeStyle = '#75495d';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(-19, -33); c.lineTo(1, -10); c.moveTo(19, -33); c.lineTo(-7, -3);
    c.moveTo(-21, -3); c.lineTo(21, -3); c.lineTo(20, 8); c.lineTo(-20, 8); c.closePath();
    c.moveTo(-7, 8); c.lineTo(-10, 39); c.stroke();
  }
  c.restore();
}
function iconTexture(i) {
  assets.icons ??= [0, 1, 2].map(index => surface(256, (c, n) => emblem(c, index, n / 2, n / 2, 220)));
  return assets.icons[i];
}
function iconPlane(parent, i, x, y, z, size, tint = 0xffffff) {
  const mat = new THREE.MeshBasicMaterial({ map: iconTexture(i), color: tint, transparent: true, depthWrite: false, toneMapped: false });
  return place(parent, new THREE.PlaneGeometry(size, size), mat, x, y, z);
}
function treeTrunk(parent, shoulder) {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.01, 0.01, 0.025),
    new THREE.Vector3(-0.021, 0.35, 0.051),
    new THREE.Vector3(-0.105, 0.82, 0.06),
    shoulder.clone().multiplyScalar(0.8),
    shoulder.clone().multiplyScalar(1.16)
  ]);
  const length = 22, radial = 16;
  const geo = new THREE.TubeGeometry(curve, length, 1, radial, false);
  const position = geo.attributes.position;
  const center = new THREE.Vector3(), direction = new THREE.Vector3();
  const tones = new Float32Array(position.count * 3);
  const color = new THREE.Color();
  for (let row = 0; row <= length; row++) {
    const t = row / length;
    curve.getPointAt(t, center);
    const radius = 0.35 - 0.209 * t + 0.055 * Math.exp(-t * 12);
    for (let col = 0; col <= radial; col++) {
      const i = row * (radial + 1) + col;
      const angle = col / radial * 2 * Math.PI;
      const ridge = Math.cos(angle * 5 + t * 2) * 0.021 + Math.sin(angle * 8 - t * 3) * 0.01;
      direction.fromBufferAttribute(position, i).sub(center).multiplyScalar(radius + ridge).add(center);
      position.setXYZ(i, direction.x, direction.y, direction.z);
      color.setHex(0x76534c).multiplyScalar(0.89 + 0.16 * (0.5 + Math.sin(angle * 5 + t * 4) * 0.5));
      color.toArray(tones, i * 3);
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(tones, 3));
  geo.computeVertexNormals();
  place(parent, geo, standard(0xffffff, { vertexColors: true }), 0, 0, 0);
}
function branchTrees(parent, x, y, z, scale, seed, density) {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  root.scale.setScalar(scale);
  parent.add(root);
  const rng = random(seed);
  const limbs = [], buds = [];
  const trunk = new THREE.Vector3(0.21, 1.54, -0.02);
  treeTrunk(root, trunk);
  function grow(from, heading, length, width, level) {
    const to = from.clone().addScaledVector(heading, length);
    if (level < 2) {
      const bend = from.clone().lerp(to, 0.56);
      bend.y -= length * 0.17;
      limbs.push([from, bend, width, 0x785953], [bend, to, width * 0.72, 0x80605b]);
    } else {
      limbs.push([from, to, width, 0x9a6d67]);
    }
    if (level >= 2) {
      const count = level === 2 ? Math.ceil(density / 4) : Math.ceil(density / 6);
      for (let i = 0; i < count; i++) {
        const at = from.clone().lerp(to, 0.32 + rng() * 0.9);
        at.x += (rng() - 0.5) * 0.53;
        at.y += (rng() - 0.42) * 0.46;
        at.z += (rng() - 0.5) * 0.63;
        buds.push([at, 0.045 + rng() * 0.068, rng() * Math.PI * 2]);
      }
    }
    if (level === 3) return;
    const forks = level === 0 ? 3 : 2;
    for (let i = 0; i < forks; i++) {
      const turn = (rng() - 0.5) * 1.35 + (i - (forks - 1) / 2) * 0.42;
      const direction = heading.clone().applyAxisAngle(up, turn);
      direction.y += rng() * 0.39 - 0.03;
      direction.normalize();
      grow(from.clone().lerp(to, 0.57 + i / forks * 0.42), direction, length * (0.57 + rng() * 0.22), width * 0.53, level + 1);
    }
  }
  for (let i = 0; i < 10; i++) {
    const a = (i / 10 + rng() * 0.055) * Math.PI * 2;
    const direction = new THREE.Vector3(Math.cos(a), 0.22 + rng() * 1.14, Math.sin(a) * 0.66).normalize();
    grow(trunk.clone().multiplyScalar(0.82 + rng() * 0.24), direction, 1.37 + rng() * 0.68, 0.11 + rng() * 0.06, 0);
  }
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    limbs.push([new THREE.Vector3(Math.cos(a) * 0.64, 0.018, Math.sin(a) * 0.61), new THREE.Vector3(0, 0.55, 0), 0.16, 0x63423c]);
  }
  const branches = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.48, 1, 1, 7), standard(0xffffff), limbs.length);
  const direction = new THREE.Vector3();
  limbs.forEach(([a, b, width, color], i) => {
    direction.subVectors(b, a);
    pose.position.copy(a).lerp(b, 0.5);
    pose.scale.set(width, direction.length() * 1.045, width);
    pose.quaternion.setFromUnitVectors(up, direction.normalize());
    pose.updateMatrix();
    branches.setMatrixAt(i, pose.matrix);
    branches.setColorAt(i, outline.setHex(color));
  });
  const junctions = limbs.filter(([, , width]) => width >= 0.055);
  const knots = new THREE.InstancedMesh(petalShape, standard(0xffffff), junctions.length);
  junctions.forEach(([a, b, width, color], i) => {
    pose.position.copy(b);
    pose.quaternion.setFromUnitVectors(up, direction.subVectors(b, a).normalize());
    pose.scale.set(width * 0.57, width * 0.74, width * 0.57);
    pose.updateMatrix();
    knots.setMatrixAt(i, pose.matrix);
    knots.setColorAt(i, outline.setHex(color));
  });
  root.add(branches, knots);
  const blooms = new THREE.InstancedMesh(petalShape, standard(0xffffff, { roughness: 0.9 }), buds.length * 5);
  const hearts = new THREE.InstancedMesh(petalShape, standard(0xffc17b), buds.length);
  const palette = [0xf9b6cb, 0xffcad8, 0xf296b2, 0xffdce4, 0xf7a8c7];
  const axis = new THREE.Quaternion(), tilt = new THREE.Euler(), offset = new THREE.Vector3();
  buds.forEach(([at, r, spin], i) => {
    axis.setFromEuler(tilt.set(rng() * 2.8 - 1.4, rng() * 2.7 - 1.35, spin));
    pose.quaternion.copy(axis);
    pose.position.copy(at);
    pose.scale.setScalar(r * 0.24);
    pose.updateMatrix();
    hearts.setMatrixAt(i, pose.matrix);
    const shade = palette[Math.floor(rng() * palette.length)];
    for (let j = 0; j < 5; j++) {
      const a = j * Math.PI * 2 / 5;
      pose.position.copy(at).add(offset.set(Math.sin(a) * r * 0.65, Math.cos(a) * r * 0.65, 0).applyQuaternion(axis));
      pose.quaternion.copy(axis);
      pose.rotateZ(-a);
      pose.scale.set(r * 0.5, r * 0.72, r * 0.2);
      pose.updateMatrix();
      blooms.setMatrixAt(i * 5 + j, pose.matrix);
      blooms.setColorAt(i * 5 + j, outline.setHex(shade));
    }
  });
  root.add(blooms, hearts);
  return root;
}
function cylinder(parent, material, a, b, wa, wb, segments = 12) {
  const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
  const direction = end.clone().sub(start);
  const part = new THREE.Mesh(new THREE.CylinderGeometry(wb, wa, direction.length(), segments), material);
  part.position.copy(start).lerp(end, 0.5);
  part.quaternion.setFromUnitVectors(up, direction.normalize());
  parent.add(part);
  return part;
}
const animeModels = [
  { file: 'luffy', label: 'Luffy', name: 'Monkey D. Luffy', series: 'One Piece', story: 'Luffy captains the Straw Hat Pirates. He sails in search of the One Piece treasure and dreams of becoming King of the Pirates.' },
  { file: 'tanjiro', label: 'Tanjiro', name: 'Tanjiro Kamado', series: 'Demon Slayer: Kimetsu no Yaiba', story: 'Tanjiro joins the Demon Slayer Corps after his sister Nezuko becomes a demon. He sets out to find a way to make her human again.' },
  { file: 'mikasa', label: 'Mikasa', name: 'Mikasa Ackerman', series: 'Attack on Titan', story: 'Mikasa grows up with Eren and Armin and trains to fight the Titans threatening humanity. Her red scarf is a gift from Eren and a reminder of their shared childhood.' }
];
const sakuraStory = 'Sakura are cherry blossoms. In spring, people in Japan gather under flowering trees for hanami, the tradition of viewing the blossoms together.';
const kimonoStory = 'The kimono is a traditional Japanese garment wrapped around the body and often tied with a broad sash called an obi.';
function exhibitModel(parent, file, x, y, z, scale = 1) {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  root.scale.setScalar(scale);
  root.userData.moving = true;
  parent.add(root);
  const pickBox = place(root, unitBox, assets.modelPickMaterial ??= new THREE.MeshBasicMaterial({ visible: false }), 0, 0, 0);
  pickBox.visible = false;
  const loader = assets.modelLoader ??= new GLTFLoader();
  const models = assets.modelFiles ??= new Map();
  if (!models.has(file)) models.set(file, loader.loadAsync('./models/' + file + '.glb'));
  const loaded = models.get(file).then(({ scene }) => {
    const exhibit = scene.clone(true);
    const bounds = new THREE.Box3().setFromObject(exhibit, true);
    exhibit.traverse(object => { if (object.isMesh) object.raycast = () => {}; });
    if (!pickBox.userData.fixed) {
      bounds.getSize(pickBox.scale).multiplyScalar(0.94);
      bounds.getCenter(pickBox.position);
    }
    root.add(exhibit);
    pickBox.visible = true;
    return exhibit;
  }).catch(error => {
    console.warn('Could not load exhibit ' + file + '.', error);
    return null;
  });
  return { root, pickBox, loaded };
}
function exhibitLabel(parent, name) {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 80;
  const c = canvas.getContext('2d');
  c.fillStyle = '#49364d';
  c.strokeStyle = '#e7c7da';
  c.lineWidth = 3;
  c.beginPath();
  c.roundRect(4, 4, 376, 72, 12);
  c.fill();
  c.stroke();
  c.fillStyle = '#fff1e8';
  c.font = '500 39px Georgia, serif';
  c.textBaseline = 'middle';
  c.textAlign = 'center';
  c.fillText(name, 192, 40, 350);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return place(parent, new THREE.PlaneGeometry(1.12, 0.233), new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, toneMapped: false
  }), 0, 0.205, 0.91);
}
function animeDisplays(g, lobby = false) {
  const accents = [0xeeb4ff, 0xc1d5ff, 0xffcfaa];
  const z = lobby ? -5.8 : -2.28;
  animeModels.forEach(({ file, label, name, series, story }, i) => {
    const pedestal = new THREE.Group();
    pedestal.position.set((i - 1) * (lobby ? 1.74 : 2.47), 0, z + (i === 1 ? -0.28 : 0.12));
    pedestal.scale.setScalar(lobby ? 0.66 : 1);
    g.add(pedestal);
    const depth = file === 'tanjiro' ? 1.20 : 1;
    for (const [y, r1, r2, height, color] of [[0.093, 0.86, 0.93, 0.17, 0x63536e], [0.197, 0.88, 0.89, 0.052, 0xc5aabc], [0.235, 0.82, 0.86, 0.04, 0xe4cdd7]]) {
      place(pedestal, new THREE.CylinderGeometry(r1, r2, height, 56), standard(color), 0, y, 0, 1, 1, depth);
    }
    const ring = place(pedestal, new THREE.TorusGeometry(0.885, 0.014, 7, 56), solid(accents[i]), 0, 0.158, 0, 1, depth, 1);
    ring.rotation.x = -Math.PI / 2;
    pool(pedestal, 0, 0.258, 0, 1.52, 1.62 * depth, accents[i], 0.27);
    pool(pedestal, 0.09, 0.008, 0.37, 2.60, 2.18, 0x493753, 0.47);
    const display = exhibitModel(pedestal, file, file === 'luffy' ? 0.12 : 0, 0.255, 0);
    display.root.rotation.y = [-0.07, 0.08, -0.12][i];
    exhibitLabel(pedestal, label).position.z = depth * 0.91;
    if (!lobby) target(g, pedestal, () => {
      inspectedAnime.add(file);
      if (inspectedAnime.size === animeModels.length) award(3);
      info(name, series + ' · ' + story);
    }, 'exhibit');
  });
}
function silk() {
  return assets.silk ??= surface(1024, (c, n) => {
    const rng = random(63);
    const gradient = c.createLinearGradient(0, 0, n * 0.43, n);
    gradient.addColorStop(0, '#f9e7d5');
    gradient.addColorStop(0.45, '#eed8c8');
    gradient.addColorStop(0.64, '#d8b2b8');
    gradient.addColorStop(0.83, '#777192');
    gradient.addColorStop(1, '#555271');
    c.fillStyle = gradient;
    c.fillRect(0, 0, n, n);
    for (let i = 0; i < 92; i++) {
      const x = (i % 12) * 99 - 50;
      const y = 477 + Math.floor(i / 12) * 85 + (i % 2) * 23;
      c.strokeStyle = i % 2 ? '#d6a68193' : '#f5cfa382';
      c.lineWidth = 2;
      for (let j = 0; j < 3; j++) {
        c.beginPath();
        c.ellipse(x, y, 42 - j * 9, 32 - j * 6, 0, Math.PI, Math.PI * 2);
        c.stroke();
      }
    }
    for (let i = 0; i < 78; i++) {
      const y = 225 + rng() * 810, x = rng() * n;
      if (y < 505 && x < 505 && rng() < 0.84) continue;
      const size = 10 + rng() * 34;
      c.strokeStyle = '#cd9f73c0';
      c.lineWidth = 2.8;
      c.beginPath();
      c.moveTo(x - size, y + size);
      c.quadraticCurveTo(x + size * 0.34, y + size * 0.49, x, y);
      c.stroke();
      flower(c, x, y, size, ['#f6ddc4', '#f09fab', '#ecc0b2', '#f5c7d1'][i % 4], '#dbaa7f');
    }
  });
}
function obiPattern() {
  return assets.obi ??= surface(256, (c, n) => {
    c.fillStyle = '#695274';
    c.fillRect(0, 0, n, n);
    c.strokeStyle = '#d9aa81';
    c.lineWidth = 2.5;
    for (let x = -32; x < n + 64; x += 32) {
      for (let y = -32; y < n + 32; y += 32) {
        c.strokeRect(x + 16, y + 16, 18, 18);
        c.save();
        c.translate(x, y);
        c.rotate(Math.PI / 4);
        c.strokeRect(-13, -13, 26, 26);
        c.restore();
      }
    }
  });
}
function clothPiece(parent, shape, thickness, front, side, z) {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness, bevelEnabled: true, bevelSize: 0.028, bevelThickness: 0.027,
    bevelSegments: 3, curveSegments: 10, steps: 1
  });
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox;
  const position = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i);
    if (i < geo.groups[0].count) uv.setXY(i, (x - min.x) / (max.x - min.x), (y - min.y) / (max.y - min.y));
    const drape = 0.034 * Math.sin((y - 0.92) * 11 + Math.abs(x) * 7);
    position.setZ(i, position.getZ(i) + drape);
  }
  geo.computeVertexNormals();
  return place(parent, geo, [front, side], 0, 0, z);
}
function fabricDrape(top, bottom, height, amplitude) {
  const geometry = new THREE.CylinderGeometry(top, bottom, height, 52, 10);
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const a = Math.atan2(x, z);
    const ripple = amplitude * (Math.cos(a * 7) + 0.5 * Math.cos(a * 11 + y * 2.2));
    pos.setXYZ(i, x + ripple * Math.sin(a), y, z + ripple * Math.cos(a));
  }
  geometry.computeVertexNormals();
  return geometry;
}
function tailoring(parent, x, y, z, scale) {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  root.scale.setScalar(scale);
  parent.add(root);
  const textile = standard(0xffffff, { map: silk(), roughness: 0.82 });
  const lining = standard(0xd2a195);
  const ivory = standard(0xffe5d2), seam = standard(0xd4908d), gold = standard(0xc79c73);
  const sash = standard(0xeec7a6, { map: obiPattern() });
  place(root, fabricDrape(0.418, 0.505, 1.1, 0.018), textile, 0, 0.63, 0, 1, 1, 0.69);
  place(root, fabricDrape(0.47, 0.411, 0.76, 0.013), textile, 0, 1.56, 0, 1, 1, 0.68);
  for (const s of [-1, 1]) {
    const sleeve = new THREE.Shape();
    sleeve.moveTo(s * 0.34, 1.92);
    sleeve.bezierCurveTo(s * 0.61, 1.86, s * 0.85, 1.46, s * 1.06, 1.31);
    sleeve.quadraticCurveTo(s * 1.10, 1.27, s * 1.045, 1.19);
    sleeve.bezierCurveTo(s * 0.92, 1.0, s * 0.91, 0.72, s * 0.69, 0.63);
    sleeve.bezierCurveTo(s * 0.45, 0.52, s * 0.40, 0.86, s * 0.41, 1.17);
    sleeve.quadraticCurveTo(s * 0.34, 1.57, s * 0.34, 1.92);
    sleeve.closePath();
    clothPiece(root, sleeve, 0.18, textile, lining, -0.105);
  }
  place(root, new THREE.CylinderGeometry(0.14, 0.195, 0.16, 32), ivory, 0, 1.97, 0, 1, 1, 0.86);
  cylinder(root, gold, [0, 2.015, 0], [0, 2.22, 0], 0.15, 0.11);
  ball(root, gold, 0, 2.25, 0, 0.087, 0.121, 0.087);
  const collar = [
    [[-0.21, 2.025, 0.14], [-0.135, 1.84, 0.31], [0.072, 1.683, 0.33]],
    [[0.21, 2.025, 0.15], [0.122, 1.82, 0.333], [-0.208, 1.425, 0.342]]
  ];
  for (const points of collar) {
    const path = new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point)));
    place(root, new THREE.TubeGeometry(path, 16, 0.036, 8, false), ivory, 0, 0, 0);
    const piping = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x + 0.021, y, z + 0.032)));
    place(root, new THREE.TubeGeometry(piping, 16, 0.0085, 6, false), seam, 0, 0, 0);
  }
  place(root, new THREE.CylinderGeometry(0.46, 0.455, 0.29, 34), sash, 0, 1.28, 0, 1, 1, 0.79);
  for (const yy of [1.145, 1.43]) place(root, new THREE.CylinderGeometry(0.469, 0.464, 0.047, 34), seam, 0, yy, 0, 1, 1, 0.79);
  place(root, new THREE.CylinderGeometry(0.47, 0.47, 0.024, 30), gold, 0, 1.265, 0, 1, 1, 0.8);
  for (const s of [-1, 1]) {
    const bow = ball(root, sash, s * 0.21, 1.31, -0.35, 0.24, 0.189, 0.15);
    bow.rotation.z = -s * 0.32;
  }
  ball(root, seam, 0, 1.31, -0.435, 0.1, 0.13, 0.09);
  box(root, gold, 0, 0.025, 0, 1.04, 0.08, 0.72);
  return root;
}
function marker(parent, x, y, z, highlight = false) {
  const marker = new THREE.Group();
  marker.position.set(x, y, z);
  parent.add(marker);
  const r = 0.125;
  const color = highlight ? 0xffddb0 : 0xe3e6dc;
  place(marker, new THREE.CircleGeometry(r + 0.025, 32), new THREE.MeshBasicMaterial({
    color: 0x2c414b, side: THREE.DoubleSide
  }), 0, 0, 0);
  place(marker, new THREE.TorusGeometry(r, 0.013, 8, 40), solid(color), 0, 0, 0.01);
  box(marker, solid(color), 0, 0.013, 0.013, 0.074, 0.012, 0.01);
  box(marker, solid(color), 0, 0.013, 0.013, 0.012, 0.074, 0.01);
  place(marker, assets.markerPick ??= new THREE.SphereGeometry(0.22, 8, 6), assets.modelPickMaterial, 0, 0, 0.014);
  return marker;
}
function motionHandle(parent, x, y, z) {
  const handle = new THREE.Group();
  handle.position.set(x, y, z);
  parent.add(handle);
  const glow = solid(0xffd7ac);
  place(handle, new THREE.CircleGeometry(0.218, 32), new THREE.MeshBasicMaterial({
    color: 0x35434b, side: THREE.DoubleSide
  }), 0, 0, 0);
  place(handle, new THREE.TorusGeometry(0.205, 0.013, 8, 44), glow, 0, 0, 0.012);
  box(handle, glow, 0, 0, 0.018, 0.224, 0.016, 0.012);
  for (const side of [-1, 1]) {
    for (const tilt of [-1, 1]) {
      box(handle, glow, side * 0.081, tilt * 0.033, 0.018, 0.095, 0.014, 0.012).rotation.z = side * tilt * -0.72;
    }
  }
  aura(handle, 0, 0, 0.008, 0.68, 0.68, 0xffc2a8, 0.34);
  return handle;
}
function visitorGesture(distance, start, motion, complete, release = () => {}) {
  let active = false, finished = false, assistStart = null;
  const gesture = {
    begin() {
      if (active) return false;
      active = true;
      finished = false;
      start();
      return true;
    },
    move(displacement) {
      if (!active || finished) return;
      const progress = THREE.MathUtils.clamp(displacement / distance, -1, 1);
      motion(progress);
      if (Math.abs(progress) < 1) return;
      finished = true;
      complete();
    },
    end() {
      if (!active) return;
      active = false;
      assistStart = null;
      release();
    },
    assist() {
      if (gesture.begin()) assistStart = elapsed;
    },
    update(time) {
      if (assistStart === null) return;
      const t = THREE.MathUtils.clamp((time - assistStart) / 0.85, 0, 1);
      gesture.move(distance * THREE.MathUtils.smoothstep(t, 0, 1));
      if (t === 1) gesture.end();
    }
  };
  return gesture;
}
function atelier(g, beam) {
  stage(g, 0.47, 0.23, -1.85, 3.63, 0.66);
  arch(g, 0.52, 0.23, -2.19, 1.61, 2.11, 0xffc2ad, false);
  const mannequin = new THREE.Group();
  mannequin.position.set(0.53, 0.26, -1.80);
  mannequin.userData.moving = true;
  g.add(mannequin);
  const fallback = tailoring(mannequin, 0, 0, 0, 1.20);
  const imported = exhibitModel(mannequin, 'kimono', 0, 0.12, 0);
  const displayStand = new THREE.Group();
  displayStand.visible = false;
  mannequin.add(displayStand);
  const walnut = standard(0x745341, { map: wood() });
  const brass = standard(0xbc986b, { metalness: 0.4, roughness: 0.52 });
  place(displayStand, new THREE.CylinderGeometry(0.57, 0.67, 0.10, 56), walnut, 0, 0.065, 0);
  place(displayStand, new THREE.CylinderGeometry(0.552, 0.57, 0.018, 56), brass, 0, 0.118, 0);
  cylinder(displayStand, walnut, [0, 0.08, 0], [0, 2.81, 0], 0.10, 0.075);
  ball(displayStand, walnut, 0, 2.77, 0, 0.117, 0.188, 0.109);
  pool(g, 0.53, 0.257, -1.70, 2.28, 1.97, 0x121b23, 0.62);
  const handle = motionHandle(g, 0.52, 0.79, -1.21);
  const markerPosition = new THREE.Vector3();
  const points = [[0.22, 2.52, 0.32], [0.98, 1.66, 0.28], [-0.18, 1.35, 0.42]];
  const details = [
    ['Wearing a kimono', 'For everyday and ceremonial wear, the left side of a kimono crosses over the right. A wide sash called an obi usually holds the layers in place.'],
    ['Kimono for special occasions', 'The type of kimono depends on the occasion. The furisode, with long hanging sleeves, is traditionally worn by unmarried women at formal events.'],
    ['Crane and turtle', 'In Japan, cranes and turtles are symbols of long life and good fortune. These motifs often appear on kimono for celebrations.']
  ];
  const markers = points.map(([x, y, z], i) => {
    const detail = marker(g, x, y, z, i === 1);
    target(g, detail, () => info(...details[i]), 'cloth');
    return detail;
  });
  let beginYaw = 0;
  const turn = visitorGesture(0.47, () => {
    beginYaw = mannequin.rotation.y;
    audio.cue('cloth');
  }, amount => {
    mannequin.rotation.y = beginYaw + amount * Math.PI * 0.76;
  }, () => {
    award(4);
    info('Patterns with meaning', 'Kimono patterns can reflect the season or express a wish for the wearer. Here, the cranes and turtles represent a wish for a long life.');
  });
  g.userData.assist = turn.assist;
  g.userData.cancelGesture = turn.end;
  target(g, handle, showSceneCard, 'cloth', turn);

  const mirror = new THREE.Group();
  mirror.position.set(-2.47, 1.79, -2.35);
  mirror.rotation.y = 0.30;
  g.add(mirror);
  box(mirror, beam, 0, 0, -0.045, 1.72, 2.55, 0.13);
  for (const x of [-0.823, 0.823]) box(mirror, brass, x, 0, 0.044, 0.026, 2.43, 0.024);
  for (const y of [-1.221, 1.221]) box(mirror, brass, 0, y, 0.044, 1.67, 0.027, 0.024);
  const fitting = new THREE.Scene();
  fitting.background = new THREE.Color(0x735d79);
  fitting.add(new THREE.HemisphereLight(0xffeee0, 0x748795, 2.15));
  const fittingKey = new THREE.DirectionalLight(0xffe6ce, 2.05);
  fittingKey.position.set(-3, 4, 5);
  fitting.add(fittingKey);
  const reverse = new THREE.Group();
  reverse.rotation.y = Math.PI * 0.93;
  reverse.add(fallback.clone(true));
  fitting.add(reverse);
  const fittingCamera = new THREE.OrthographicCamera(-1.57, 1.57, 2.30, -2.30, 0.05, 12);
  fittingCamera.position.set(0, 1.43, 5);
  fittingCamera.lookAt(0, 1.43, 0);
  const mirrorView = new THREE.WebGLRenderTarget(448, 656);
  let needsMirror = true;
  imported.loaded.then(exhibit => {
    if (!exhibit) {
      details[2] = ['Obi', 'A broad sash wraps the waist. Its knot and texture change the silhouette.'];
      return;
    }
    fallback.visible = false;
    displayStand.visible = true;
    reverse.clear();
    const garment = exhibit.clone(true);
    garment.position.y += imported.root.position.y;
    reverse.add(displayStand.clone(true), garment);
    needsMirror = true;
  });
  g.userData.prepare = () => {
    if (!needsMirror) return;
    const previous = renderer.getRenderTarget(), xr = renderer.xr.enabled;
    try {
      renderer.xr.enabled = false;
      renderer.setRenderTarget(mirrorView);
      renderer.render(fitting, fittingCamera);
      needsMirror = false;
    } finally {
      renderer.setRenderTarget(previous);
      renderer.xr.enabled = xr;
    }
  };
  place(mirror, new THREE.PlaneGeometry(1.63, 2.39), new THREE.MeshBasicMaterial({
    map: mirrorView.texture, toneMapped: false
  }), 0, 0, 0.038);
  const textile = standard(0x595174);
  box(g, textile, 3.33, 2.32, -4.45, 0.92, 1.6, 0.024);
  iconPlane(g, 2, 3.33, 2.32, -4.41, 0.73);
  for (const y of [0.4, 1.1, 1.83]) {
    box(g, beam, 5.15, y, -4.52, 2.35, 0.1, 0.72);
    for (let stack = 0; stack < 2; stack++) for (let fold = 0; fold < 3; fold++) {
      const material = standard([0xe7b3ab, 0xa397bc, 0xe6c8b6][(fold + stack) % 3]);
      const cloth = ball(g, material, 4.63 + stack * 0.9, y + 0.11 + fold * 0.105, -4.44, 0.33, 0.07, 0.23);
      cloth.rotation.y = fold * 0.06;
    }
  }
  shoji(g, beam, -5.35, 1.85, -4.18, 2.05, 3.65, 0.19);
  branchTrees(g, -5.9, 0, -5.85, 0.83, 56, 7);
  return time => {
    turn.update(time);
    handle.lookAt(headPosition);
    markers.forEach((detail, i) => {
      markerPosition.set(...points[i]).applyAxisAngle(up, mannequin.rotation.y);
      detail.position.copy(mannequin.position).add(markerPosition);
      detail.lookAt(headPosition);
    });
  };
}
function opening(g, beam) {
  const x = -0.78, z = -1.38;
  stage(g, x, 0.23, z, 2.54, 0.72);
  shoji(g, beam, x, 1.62, z - 0.54, 2.7, 2.77);
  arch(g, x, 0.23, z - 0.40, 1.09, 1.88, 0xffbdad, false);
  const bloom = new THREE.Group();
  bloom.position.set(x, 1.96, z + 0.19);
  g.add(bloom);
  aura(bloom, 0, 0, -0.06, 1.84, 1.84, 0xffa9d8, 0.35);
  const petal = standard(0xffb7d2);
  for (let i = 0; i < 5; i++) {
    const a = i * Math.PI * 2 / 5;
    ball(bloom, petal, Math.sin(a) * 0.245, Math.cos(a) * 0.245, 0, 0.145, 0.223, 0.063).rotation.z = -a;
  }
  ball(bloom, standard(0xffcb91), 0, 0, 0.045, 0.079, 0.079, 0.051);
  const ring = place(bloom, new THREE.TorusGeometry(0.55, 0.011, 8, 56), solid(0xffe1c6), 0, 0, 0);
  target(g, bloom, () => go(1), 'portal');
  return time => {
    bloom.position.y = 1.96 + Math.sin(time * 1.45) * 0.044;
    ring.scale.setScalar(1 + Math.sin(time * 1.82) * 0.044);
  };
}

function build(index) {
  const g = new THREE.Group();
  g.userData.targets = [];
  const beam = index === 2 ? null : hall(g, index);
  const petals = driftingPetals(g, index * 34 + 12, index === 2);
  let animate = () => {};
  if (index === 0) {
    animate = opening(g, beam);
  } else if (index === 1) {
    const alcove = new THREE.Group();
    alcove.position.set(-5.9, 0, -5.5);
    g.add(alcove);
    box(alcove, solid(0xc4d9f3), 0, 2.06, -2.65, 5.9, 3.92, 0.12);
    box(alcove, standard(0xbeb0ba, { map: gravel() }), 0, 0.018, -0.65, 5.8, 0.05, 4.45);
    greenery(alcove, 29, 36, 0.75, -0.9, 0.3);
    exhibitModel(alcove, 'sakura-tree', -0.53, 0.075, -0.85, 1.62);
    stoneLantern(alcove, -1.52, 0.38);
    for (const x of [-2.73, 2.73]) box(alcove, beam, x, 2.03, 0.64, 0.22, 4.05, 0.25);
    animeDisplays(g, true);
    shoji(g, beam, 6.55, 1.78, -5.04, 4.04, 3.54);
    stage(g, 5.88, 0.25, -4.12, 1.63, 0.65);
    arch(g, 5.88, 0.25, -4.35, 0.98, 1.43, 0xffbbac, false);
    exhibitModel(g, 'kimono', 5.88, 0.35, -4.11, 0.72);
    stage(g, 0, 0.23, -1.06, 4.53, 0.61);
    for (let i = 0; i < 3; i++) {
      const portal = arch(g, (i - 1) * 2.55, 0.23, -1.47 + (i === 1 ? -0.18 : 0), 0.88, 1.95, [0xffc2b4, 0xf2c3ed, 0xffc5a2][i]);
      iconPlane(portal, i, 0, 1.61, 0.035, 1.16, i === 1 ? 0x66679b : 0xffffff);
      target(g, portal, () => go(i + 2), 'portal');
    }
  } else if (index === 2) {
    const bed = new THREE.Vector3(0.55, 0.25, -2.45);
    const trunkX = bed.x - 0.08, trunkZ = bed.z + 0.28;
    const treeShadow = createSakuraShadow(bed);
    garden(g, bed, treeShadow);
    const placeholder = new THREE.Group();
    placeholder.userData.moving = true;
    g.add(placeholder);
    branchTrees(placeholder, trunkX, bed.y, trunkZ, 0.96, 33, 7);
    // Rotate around the visible trunk, which is offset from the model origin.
    const treeYaw = 0.19;
    const originOffset = new THREE.Vector3(0.42, 0, -0.12).applyAxisAngle(up, treeYaw);
    const tree = exhibitModel(g, 'sakura-tree', trunkX + originOffset.x, bed.y, trunkZ + originOffset.z, 2.65);
    tree.root.rotation.y = treeYaw;
    tree.pickBox.position.set(0, 1.09, -0.11);
    tree.pickBox.scale.set(1.87, 0.55, 1.11);
    tree.pickBox.userData.fixed = true;
    pool(g, trunkX, bed.y + 0.004, trunkZ, 0.63, 0.51, 0x40372b, 0.56);
    tree.loaded.then(exhibit => {
      if (!exhibit) return;
      placeholder.visible = false;
      treeShadow.bake(exhibit);
    });
    const handleX = trunkX + 0.29;
    const handle = motionHandle(g, handleX, bed.y + 1.54, trunkZ + 0.42);
    let slide = 0;
    let held = false;
    const sweep = visitorGesture(0.46, () => { held = true; }, amount => {
      slide = amount * 0.69;
      handle.position.x = handleX + slide;
    }, () => {
      audio.cue('petals');
      petals.burst();
      award(2);
      info('Hanami', 'Hanami means flower viewing. Friends and families often picnic beneath the sakura. The blossoms are brief, and flowering moves from southern Japan toward the north.');
    }, () => { held = false; });
    g.userData.assist = sweep.assist;
    g.userData.cancelGesture = sweep.end;
    target(g, tree.root, () => info('Sakura', sakuraStory), 'select');
    target(g, handle, showSceneCard, 'select', sweep);
    animate = (time, dt) => {
      sweep.update(time);
      if (!held) slide *= Math.exp(-dt * 10);
      handle.position.x = handleX + slide;
      handle.lookAt(headPosition);
    };
  } else if (index === 3) {
    animeDisplays(g);
  } else if (index === 4) {
    animate = atelier(g, beam);
  } else {
    stage(g, 0, 0.25, -1.65, 3.10, 0.68);
    const coins = colors.map((color, i) => {
      const token = new THREE.Group();
      const x = (i - 1) * 1.73;
      token.position.set(x, 0.97, -1.70);
      g.add(token);
      place(g, new THREE.CylinderGeometry(0.40, 0.44, 0.18, 40), standard(0x414e54), x, 0.34, -1.70);
      const face = standard(color, { roughness: 0.62, metalness: 0.21 });
      const disk = place(token, new THREE.CylinderGeometry(0.54, 0.54, 0.12, 64), face, 0, 0, 0);
      disk.rotation.x = Math.PI / 2;
      const rim = place(token, new THREE.TorusGeometry(0.478, 0.014, 8, 56), standard(0xe0ba81), 0, 0, 0.067);
      rim.rotation.z = Math.PI / 2;
      iconPlane(token, i, 0, 0, 0.072, 0.68, 0xffe0b3);
      return { face, color };
    });
    g.userData.refreshStamps = () => coins.forEach(({ face, color }, i) => {
      face.color.setHex(visited.has(names[i + 2]) ? color : 0x59616b);
    });
  }
  g.userData.animate = (time, dt) => {
    petals.update(time, dt);
    animate(time, dt);
  };
  batchArchitecture(g);
  return g;
}
function gravel() {
  return assets.gravel ??= surface(512, (c, n) => {
    const rng = random(91);
    c.fillStyle = '#bdb0b3';
    c.fillRect(0, 0, n, n);
    for (let i = 0; i < 9200; i++) {
      c.fillStyle = i % 2 ? '#e6d1cd64' : '#786c7942';
      c.fillRect(rng() * n, rng() * n, rng() * 2.8 + 0.3, rng() * 1.45 + 0.3);
    }
  });
}
function greenery(parent, seed, count, spread, z, radius, sheltered = false, clearings = []) {
  const rng = random(seed);
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const foliage = new THREE.InstancedMesh(geo, standard(0xffffff), count);
  const rocks = new THREE.InstancedMesh(geo, standard(0x95848a), Math.floor(count / 8));
  let plant = 0, rock = 0;
  for (let i = 0; i < count; i++) {
    const a = sheltered ? rng() * Math.PI * 1.36 + Math.PI * 0.82 : rng() * Math.PI * 2;
    const r = radius + rng() * spread;
    const size = 0.1 + rng() * 0.3;
    const x = Math.cos(a) * r;
    const gardenX = sheltered ? 4.50 * Math.tanh(x / 4.15) : x;
    const gardenZ = z + Math.sin(a) * r * 0.72;
    const yaw = rng() * 6, tilt = rng() * 0.36;
    if (clearings.some(([cx, cz, radius]) => Math.hypot(gardenX - cx, gardenZ - cz) < radius + size * 0.64)) continue;
    pose.position.set(gardenX, size * 0.42, gardenZ);
    pose.rotation.set(0.2, yaw, tilt);
    pose.scale.set(size, size * 0.73, size * 0.83);
    pose.updateMatrix();
    foliage.setMatrixAt(plant, pose.matrix);
    foliage.setColorAt(plant++, outline.setHex([0x61704d, 0x758959, 0xa3a86a, 0x859660, 0xbc7b96][i % 5]));
    if (i % 8 === 0 && rock < rocks.count) {
      pose.position.x *= 0.9;
      pose.scale.multiplyScalar(1.27);
      pose.updateMatrix();
      rocks.setMatrixAt(rock++, pose.matrix);
    }
  }
  foliage.count = plant;
  rocks.count = rock;
  parent.add(foliage, rocks);
  return { foliage, rocks };
}
function stoneLantern(parent, x, z) {
  const stone = standard(0x99909a);
  box(parent, stone, x, 0.085, z, 0.62, 0.17, 0.57);
  box(parent, stone, x, 0.26, z, 0.26, 0.24, 0.26);
  box(parent, stone, x, 0.43, z, 0.43, 0.12, 0.43);
  box(parent, solid(0xffd9a0), x, 0.61, z, 0.33, 0.26, 0.33);
  for (const dx of [-0.18, 0.18]) for (const dz of [-0.18, 0.18]) box(parent, stone, x + dx, 0.61, z + dz, 0.055, 0.28, 0.055);
  const roof = place(parent, new THREE.CylinderGeometry(0.13, 0.45, 0.24, 4), stone, x, 0.83, z);
  roof.rotation.y = Math.PI / 4;
  ball(parent, stone, x, 0.98, z, 0.09, 0.1, 0.09);
  aura(parent, x, 0.63, z, 0.72, 0.72, 0xffb26e, 0.35);
}
function createSakuraShadow(bed) {
  const light = sun.position.clone().sub(sun.target.position);
  const slope = new THREE.Vector2(light.x / light.y, light.z / light.y);
  const span = 9;
  const left = bed.x - slope.x * 1.8 - span / 2;
  const near = bed.z - slope.y * 1.8 - span / 2;
  const bounds = new THREE.Vector4(left, near, bed.y, 1 / span);
  const map = surface(512, () => {});

  function material(receiver) {
    receiver.onBeforeCompile = shader => {
      shader.uniforms.sakuraShadowMap = { value: map };
      shader.uniforms.sakuraShadowBounds = { value: bounds };
      shader.uniforms.sakuraShadowSlope = { value: slope };
      shader.vertexShader = `uniform vec4 sakuraShadowBounds;
        uniform vec2 sakuraShadowSlope;
        varying vec2 vSakuraShadowUv;
        ` + shader.vertexShader.replace('#include <project_vertex>', `
          #include <project_vertex>
          vec4 receiverPosition = vec4(transformed, 1.0);
          #ifdef USE_BATCHING
            receiverPosition = batchingMatrix * receiverPosition;
          #endif
          #ifdef USE_INSTANCING
            receiverPosition = instanceMatrix * receiverPosition;
          #endif
          vec3 worldReceiver = (modelMatrix * receiverPosition).xyz;
          vec2 footprint = worldReceiver.xz - sakuraShadowSlope * (worldReceiver.y - sakuraShadowBounds.z);
          vSakuraShadowUv = (footprint - sakuraShadowBounds.xy) * sakuraShadowBounds.w;
          vSakuraShadowUv.y = 1.0 - vSakuraShadowUv.y;
        `);
      shader.fragmentShader = `uniform sampler2D sakuraShadowMap;
        varying vec2 vSakuraShadowUv;
        ` + shader.fragmentShader.replace('#include <lights_fragment_end>', `
          #include <lights_fragment_end>
          float sakuraSunlight = 1.0 - texture2D(sakuraShadowMap, vSakuraShadowUv).a;
          reflectedLight.directDiffuse *= sakuraSunlight;
          reflectedLight.directSpecular *= sakuraSunlight;
        `);
    };
    return receiver;
  }

  function receiveModel({ loaded }) {
    loaded.then(exhibit => {
      const copies = new Map();
      exhibit?.traverse(mesh => {
        if (!mesh.isMesh || !mesh.material.isMeshStandardMaterial) return;
        const source = mesh.material;
        if (!copies.has(source)) copies.set(source, material(source.clone()));
        mesh.material = copies.get(source);
      });
    });
  }

  // Bake the tree silhouette once. Every receiver samples it at its own height.
  function bake(exhibit) {
    exhibit.updateWorldMatrix(true, true);
    const n = map.image.width;
    const c = map.image.getContext('2d');
    const bark = new Path2D(), canopy = new Path2D();
    const point = new THREE.Vector3();
    exhibit.traverse(mesh => {
      if (!mesh.isMesh) return;
      const positions = mesh.geometry.getAttribute('position'), indices = mesh.geometry.index;
      const path = mesh.material.name === 'Sakura bark' ? bark : canopy;
      const projected = new Float32Array(positions.count * 2);
      for (let i = 0; i < positions.count; i++) {
        point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
        const height = point.y - bed.y;
        projected[i * 2] = (point.x - height * slope.x - left) * n / span;
        projected[i * 2 + 1] = (point.z - height * slope.y - near) * n / span;
      }
      for (let i = 0; i < (indices?.count ?? positions.count); i += 3) {
        const a = 2 * (indices ? indices.getX(i) : i);
        const b = 2 * (indices ? indices.getX(i + 1) : i + 1);
        const d = 2 * (indices ? indices.getX(i + 2) : i + 2);
        const winding = (projected[b] - projected[a]) * (projected[d + 1] - projected[a + 1])
          - (projected[b + 1] - projected[a + 1]) * (projected[d] - projected[a]);
        const first = winding < 0 ? d : b, second = winding < 0 ? b : d;
        path.moveTo(projected[a], projected[a + 1]);
        path.lineTo(projected[first], projected[first + 1]);
        path.lineTo(projected[second], projected[second + 1]);
        path.closePath();
      }
    });
    c.save();
    c.clearRect(0, 0, n, n);
    c.fillStyle = '#000';
    c.filter = 'blur(3px)';
    c.globalAlpha = 0.72;
    c.fill(canopy);
    c.filter = 'blur(1.6px)';
    c.globalAlpha = 0.86;
    c.fill(bark);
    c.restore();
    map.needsUpdate = true;
  }
  return { bake, material, receiveModel };
}
function sakuraBed(g, { x, y, z }, shadow) {
  const ground = surface(512, (c, n) => {
    const rng = random(53);
    c.fillStyle = '#879161';
    c.fillRect(0, 0, n, n);
    // The cylinder cap maps its full diameter across this texture.
    const patches = [
      [0.51, 0.50, 0.25, '#5f6542a6'],
      [0.47, 0.66, 0.32, '#6874499b'],
      [0.24, 0.41, 0.23, '#aaa07699'],
      [0.70, 0.43, 0.29, '#a9a16e9e'],
      [0.68, 0.72, 0.22, '#63774b95']
    ];
    for (const [u, v, radius, tint] of patches) {
      const shade = c.createRadialGradient(u * n, v * n, 0, u * n, v * n, radius * n);
      shade.addColorStop(0, tint);
      shade.addColorStop(1, '#87855f00');
      c.fillStyle = shade;
      c.fillRect(0, 0, n, n);
    }
    for (let i = 0; i < 12500; i++) {
      c.fillStyle = ['#413c2429', '#d0ca9a3b', '#61774852'][i % 3];
      c.fillRect(rng() * n, rng() * n, 1 + rng() * 3, 1 + rng() * 2);
    }
    for (const [u, v, spread, count] of [[0.60, 0.38, 0.23, 94], [0.43, 0.35, 0.13, 44], [0.69, 0.60, 0.13, 35], [0.36, 0.66, 0.16, 61]]) {
      for (let i = 0; i < count; i++) {
        const angle = rng() * Math.PI * 2;
        const distance = Math.sqrt(rng()) * spread;
        const px = (u + Math.cos(angle) * distance) * n;
        const py = (v + Math.sin(angle) * distance) * n;
        c.fillStyle = ['#f6bdc9', '#e5a9b8', '#f8d3d7', '#c7859c'][i % 4];
        c.beginPath();
        c.ellipse(px, py, 1.2 + rng() * 1.6, 0.8 + rng() * 1.1, angle, 0, Math.PI * 2);
        c.fill();
      }
    }
  });
  const edge = shadow.material(standard(0xb5a69b));
  place(g, new THREE.CylinderGeometry(2.13, 2.16, 0.19, 56), edge, x, y - 0.16, z);
  const soil = shadow.material(standard(0xffffff, { map: ground }));
  place(g, new THREE.CylinderGeometry(1.99, 2.02, 0.1, 56), soil, x, y - 0.05, z);

  const rocks = exhibitModel(g, 'garden-stepping-stones', x - 0.95, y + 0.002, z - 0.14, 0.58);
  rocks.root.rotation.y = -0.46;
  shadow.receiveModel(rocks);

  const mossPatches = [
    [-1.05, 0.98, 0.26, 0.36], [-0.73, 1.23, 0.33, 0.21], [-1.37, 0.55, 0.29, 0.27],
    [0.91, 0.57, 0.29, 0.21], [1.17, 0.37, 0.42, 0.28], [1.42, 0.07, 0.27, 0.34],
    [0.97, -0.85, 0.40, 0.25], [0.48, -1.21, 0.33, 0.24], [-0.28, -1.38, 0.37, 0.23]
  ];
  const moss = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), shadow.material(standard(0xffffff)), mossPatches.length * 9);
  const rng = random(72);
  mossPatches.forEach(([cx, cz, width, depth], patch) => {
    for (let i = 0; i < 9; i++) {
      const angle = rng() * Math.PI * 2;
      const radius = Math.sqrt(rng());
      const size = 0.07 + rng() * 0.11;
      const index = patch * 9 + i;
      pose.position.set(x + cx + Math.cos(angle) * width * radius, y + 0.011, z + cz + Math.sin(angle) * depth * radius);
      pose.rotation.set(0, angle, 0);
      pose.scale.set(size, size * 0.46, size * 0.78);
      pose.updateMatrix();
      moss.setMatrixAt(index, pose.matrix);
      moss.setColorAt(index, outline.setHex([0x677748, 0x76864f, 0x89945a, 0x97a265][(i + patch) % 4]));
    }
  });

  const curb = new THREE.InstancedMesh(unitBox, edge, 52);
  for (let i = 0; i < curb.count; i++) {
    const angle = i / curb.count * Math.PI * 2;
    pose.position.set(x + Math.sin(angle) * 2.09, y - 0.145, z + Math.cos(angle) * 2.09);
    pose.rotation.set(0, angle, 0);
    pose.scale.set(0.24, 0.19, 0.155);
    pose.updateMatrix();
    curb.setMatrixAt(i, pose.matrix);
    curb.setColorAt(i, outline.setHex([0xf3ebdf, 0xe0d8cd, 0xf4efea, 0xd5c9c3][i % 4]));
  }
  g.add(moss, curb);
}
function garden(g, bed, shadow) {
  const gravelMat = shadow.material(standard(0xc4bbcf, { map: gravel() }));
  const beam = standard(0xb9a0a3, { map: wood() });
  const plaster = standard(0xf2c9be);
  const roof = standard(0x685b72);
  const decking = standard(0xf3d6c7, { map: floorWood() });
  box(g, gravelMat, 0, -0.14, -3, 24, 0.28, 24);
  box(g, decking, 0, 0.032, 4.96, 21, 0.16, 4.38);
  sakuraBed(g, bed, shadow);
  for (const side of [-1, 1]) {
    const wallX = side * 5.4;
    box(g, plaster, wallX, 1.22, -8.2, 8, 2.4, 0.18);
    box(g, roof, wallX, 2.48, -8.2, 8.15, 0.25, 0.68);
    const tiles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.081, 0.081, 0.95, 7), roof, 42);
    for (let i = 0; i < tiles.count; i++) {
      pose.position.set(wallX + (i - 20.5) * 0.195, 2.56, -8.2);
      pose.rotation.set(Math.PI / 2 - 0.22, 0, 0);
      pose.scale.setScalar(1);
      pose.updateMatrix();
      tiles.setMatrixAt(i, pose.matrix);
    }
    g.add(tiles);
    box(g, plaster, side * 7.3, 1.8, -3.5, 0.16, 3.6, 8.1);
    box(g, roof, side * 7.15, 3.68, -3.5, 1.03, 0.22, 8.35);
    box(g, decking, side * 5.99, 0.16, -0.50, 2.55, 0.28, 7.8);
    box(g, beam, side * 4.69, 0.17, -0.50, 0.15, 0.29, 7.8);
    box(g, roof, side * 5.85, 3.48, -1.18, 2.95, 0.20, 6.7).rotation.z = side * 0.07;
    for (const z of [-4.4, -2.45, -0.36, 1.81]) box(g, beam, side * 5.9, 3.37, z, 3, 0.14, 0.14).rotation.z = side * 0.07;
    box(g, beam, side * 5.37, 1.68, -4.43, 0.17, 3.37, 0.17);
    for (const z of [-6.2, -3.5, 0.2]) box(g, beam, side * 7.18, 1.83, z, 0.19, 3.65, 0.19);
    branchTrees(g, side * 5.35, 0, -9, 0.84, side === 1 ? 37 : 14, 7);
  }
  box(g, beam, 0, 2.37, -8.2, 3, 0.20, 0.25);
  for (const x of [-1.4, 1.4]) box(g, beam, x, 1.2, -8.2, 0.21, 2.4, 0.25);
  box(g, plaster, 0, 0.80, -10.4, 4.3, 1.6, 0.16);
  box(g, roof, 0, 1.67, -10.4, 4.4, 0.18, 0.49);
  lantern(g, -4.64, 2.87, -0.46, 0.72, 3.41);
  lantern(g, -4.67, 2.90, -2.84, 0.61, 3.41);
  stoneLantern(g, 3.7, -5.3);
  const samuraiX = 2.94, samuraiZ = -4.75;
  const groundCover = greenery(g, 85, 205, 4.3, -2.5, 3.1, true, [
    [-2.82, -1.72, 0.39], [3.25, -2.02, 0.35],
    [-2.93, -2.32, 0.53], [-3.29, -3.05, 0.67], [-2.21, -2.95, 0.56],
    [-2.26, -4.15, 0.62], [-2.88, -4.99, 0.67], [samuraiX, samuraiZ, 0.76]
  ]);
  shadow.material(groundCover.foliage.material);
  shadow.material(groundCover.rocks.material);
  const stonework = new THREE.Group();
  stonework.position.set(-2.87, 0.005, -3.73);
  stonework.rotation.y = Math.PI;
  g.add(stonework);
  shadow.receiveModel(exhibitModel(stonework, 'garden-stone-lantern', 0, 0, 0));
  shadow.receiveModel(exhibitModel(stonework, 'garden-stepping-stones', 0, 0, 0));
  const samurai = exhibitModel(g, 'samurai', samuraiX, 0.005, samuraiZ);
  samurai.root.rotation.y = 0.27;
  pool(g, samuraiX, 0.011, samuraiZ, 1.14, 1.14, 0x584451, 0.45);
  const tallLantern = exhibitModel(g, 'garden-lantern-tall', -2.82, 0.004, -1.72, 1.32);
  tallLantern.root.rotation.y = 0.23;
  const paperLantern = exhibitModel(g, 'garden-lantern-low', 3.25, 0.004, -2.02, 1.08);
  paperLantern.root.rotation.y = -0.27;
  pool(g, -2.82, 0.009, -1.69, 0.96, 0.79, 0x584451, 0.44);
  pool(g, 3.25, 0.009, -1.99, 0.95, 0.83, 0x584451, 0.44);
  pool(g, -2.46, 0.009, -4.87, 0.77, 0.69, 0x584451, 0.37);
  pool(g, 0.75, 0.011, bed.z + 1.70, 7.85, 6.2, 0x796a8e, 0.28);
}
function driftingPetals(parent, seed, daylight) {
  const total = 184;
  const rng = random(seed);
  const petals = new THREE.InstancedMesh(petalShape, standard(0xffffff), total);
  petals.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  petals.frustumCulled = false;
  parent.add(petals);
  const flakes = Array.from({ length: total }, (_, i) => {
    petals.setColorAt(i, outline.setHex([0xffc5d9, 0xf49ab9, 0xffd8e5][i % 3]));
    return { x: rng() * 17 - 8.5, y: rng() * 5.6, z: rng() * 12 - 8.4, spin: rng() * 6.28, speed: 0.19 + rng() * 0.49, size: 0.027 + rng() * 0.054 };
  });
  let burst = 0;
  return {
    burst() { burst = 7; },
    update(t, dt) {
      burst = Math.max(0, burst - dt);
      petals.count = burst ? total : daylight ? 88 : 48;
      for (let i = 0; i < petals.count; i++) {
        const p = flakes[i];
        p.y -= dt * p.speed * (burst ? 1.5 : 1);
        if (p.y < 0.025) p.y = 5.6;
        pose.position.set(p.x + Math.sin(t * 0.66 + p.spin) * 0.72, p.y, p.z);
        pose.rotation.set(t * 0.92 + p.spin, p.spin + t * 0.47, t * 0.74 + p.spin);
        pose.scale.set(p.size, p.size * 0.58, p.size * 0.12);
        pose.updateMatrix();
        petals.setMatrixAt(i, pose.matrix);
      }
      petals.instanceMatrix.needsUpdate = true;
    }
  };
}
function enter(index) {
  if (world) scene.remove(world);
  current = index;
  if (!worlds.has(index)) worlds.set(index, build(index));
  world = worlds.get(index); scene.add(world); targets = world.userData.targets;
  world.userData.refreshStamps?.();
  const daylight = index === 2;
  const haze = daylight ? 0xc3d4ef : 0x9d86a8;
  scene.fog.color.setHex(haze);
  renderer.setClearColor(haze, 1);
  softLight.intensity = daylight ? 2.2 : 1.82;
  sun.intensity = daylight ? 1.95 : 1.24;
  rig.position.set(0, 0, 0);
  const xr = renderer.xr.isPresenting;
  input.orbitPivot.set(index === 4 ? 0.52 : 0, 1.6, index === 2 ? -2.45 : -1.6);
  if (xr) vrNavigation.enter(index);
  input.centerView();
  input.pauseDwellUntilAimChanges();
  ui.recenter = true;
  if (!nativeQuest) document.querySelector('#scene-picker').value = index;
  showSceneCard();
  audio.ambient(index);
  if (index === 5 && visited.size === 3) audio.cue('stamp');
}
function showSceneCard() {
  const back = { label: 'Back to Lobby', action: () => go(1) };
  const xr = renderer.xr.isPresenting;
  const sweep = current === 2 && visited.has('Sakura');
  const turn = current === 4 && visited.has('Kimono');
  const cards = [
    {
      title: exhibitName,
      startMenu: true,
      body: xr ? 'Left stick to walk. Right stick to turn or teleport. Use the trigger or pinch to select.' :
        'Explore a sakura garden, an anime gallery, and a kimono atelier in 360°.',
      actions: [{ label: 'Start game', action: () => go(1) }, { label: 'Controls', action: instructions }]
    },
    { title: 'Three encounters', body: 'Sweep through blossoms, study three anime exhibits, and turn a kimono mannequin. Each completed activity earns a stamp.', actions: [{ label: 'Sakura garden', action: () => go(2) }, { label: 'Anime gallery', action: () => go(3) }, { label: 'Kimono atelier', action: () => go(4) }] },
    { title: 'Sakura and hanami', body: sakuraStory, actions: current === 2 ? [
      sweep ? { label: 'Next · Anime', action: () => go(3) } : { label: 'Assist sweep', action: world.userData.assist }, back
    ] : [back] },
    { title: 'Stories of anime', body: `Anime is Japanese animation. These three series tell stories of piracy, demons and a world threatened by Titans. Select a character to meet them. ${inspectedAnime.size} of ${animeModels.length} explored.`, actions: current === 3 ? [
      ...(visited.has('Anime') ? [{ label: 'Next · Kimono', action: () => go(4) }] : []), back
    ] : [back] },
    { title: 'Kimono atelier', body: kimonoStory, actions: current === 4 ? [
      ...(!turn ? [{ label: 'Turn the mannequin', action: world.userData.assist }] : []),
      progressAction(4) || back
    ] : [back] },
    { title: visited.size === 3 ? 'Your Culture Passport is complete' : 'Your Culture Passport', body: visited.size === 3 ? 'You earned all three cultural stamps. Reveal your keepsake to complete the visit.' : 'Complete the Sakura, Anime, and Kimono activities to collect all three stamps.', actions: visited.size === 3 ? [{ label: 'Reveal keepsake', action: keepsake }, back] : [back] }
  ];
  if (current === 1 && visited.size === 3) cards[1].actions.push({ label: 'Passport', action: () => go(5) });
  cardState = cards[current]; ui.draw();
}
function progressAction(index) {
  if (!visited.has(names[index])) return null;
  if (index === 2) return { label: 'Next · Anime', action: () => go(3) };
  if (index === 3) return { label: 'Next · Kimono', action: () => go(4) };
  if (index === 4 && visited.size === 3) return { label: 'Open passport', action: () => go(5) };
  return null;
}
function award(index) {
  if (visited.has(names[index])) return;
  visited.add(names[index]);
  audio.cue('stamp');
}
function info(title, body) {
  if (renderer.xr.isPresenting) ui.recenter = true;
  const next = progressAction(current);
  cardState = { title, body, actions: [
    ...(next ? [next] : []),
    { label: 'Continue exploring', action: showSceneCard },
    { label: 'Back to Lobby', action: () => go(1) }
  ] };
  ui.draw();
}
function keepsake() {
  const date = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date());
  cardState = { title: exhibitName, keepsake: true, body: 'Your digital keepsake · ' + date + '. Cherry blossoms, imagination, and the art of kimono — three memories to take with you.', actions: [{ label: 'Back to Lobby', action: () => go(1) }] };
  ui.draw();
  audio.cue('stamp');
}
function instructions() {
  ui.recenter = true;
  const text = renderer.xr.isPresenting ?
    'Left stick walks. Right stick turns or aims a teleport, then release on a ring. With hands, choose Move, look down, then pinch. Hold trigger or pinch to drag a brass handle. B or Y brings this board back.' :
    'In Orbit, drag to turn the view and scroll to zoom. Press O or the mode button to switch to Interact, then drag the brass handles. Right-drag always orbits. R recenters.';
  if (renderer.xr.isPresenting) {
    cardState = { title: 'VR controls', body: text, actions: [
      { label: current === 0 ? 'Back to menu' : 'Continue', action: showSceneCard },
      { label: foveation ? 'More detail' : 'Performance', action: () => {
        foveation = !foveation;
        renderer.xr.setFoveation(foveation ? 0.5 : 0);
        instructions();
      } },
      { label: 'Exit VR', action: () => renderer.xr.getSession()?.end() }
    ] };
    ui.draw();
    return;
  }
  if (current === 0) {
    cardState = { title: 'Controls', body: text, actions: [{ label: 'Back to menu', action: showSceneCard }] };
    ui.draw();
    return;
  }
  info('Take your time', text);
}
function navigateBack() {
  if (current === 0) {
    if (!cardState.startMenu) showSceneCard();
    return;
  }
  go(current === 1 ? 0 : 1);
}
function go(index) {
  if (index === current) return;
  if (transition) {
    if (transition.changed) transition.queued = index;
    return;
  }
  world?.userData.cancelGesture?.();
  audio.cue('portal');
  transition = { time: 0, next: index, changed: false };
  if (!worlds.has(index)) worlds.set(index, build(index));
  input.reset();
}

// ── Utils ─────────────────────────────────────────────────────────────
function target(group, object, action, cue, gesture) {
  object.userData.action = action;
  object.userData.cue = cue;
  object.userData.gesture = gesture;
  group.userData.targets.push(object);
}
function batchArchitecture(root) {
  // Merge only static, opaque meshes that share a material and vertex layout.
  const batches = new Map();
  root.updateMatrixWorld(true);
  function collect(node) {
    if (node.userData.action || node.userData.moving || node.isInstancedMesh || !node.visible) return;
    if (node.isMesh && node.material.isMeshStandardMaterial && !node.material.transparent) {
      const geo = node.geometry;
      const key = [node.material.id, Number(!!geo.index), ...Object.keys(geo.attributes).sort()].join('.');
      if (!batches.has(key)) batches.set(key, []);
      batches.get(key).push(node);
    }
    for (const child of node.children) collect(child);
  }
  collect(root);
  for (const meshes of batches.values()) {
    if (meshes.length < 3) continue;
    const pieces = meshes.map(mesh => mesh.geometry.clone().applyMatrix4(mesh.matrixWorld));
    const merged = mergeGeometries(pieces);
    pieces.forEach(piece => piece.dispose());
    if (!merged) continue;
    meshes.forEach(mesh => mesh.removeFromParent());
    root.add(new THREE.Mesh(merged, meshes[0].material));
  }
}
function wrap(ctx, text, x, y, width, lineHeight) {
  let line = '';
  for (const word of text.split(' ')) {
    if (ctx.measureText(line + word).width > width && line) { ctx.fillText(line.trim(), x, y); line = ''; y += lineHeight; }
    line += word + ' ';
  }
  ctx.fillText(line.trim(), x, y);
}

// Fade is head-relative, so transitions also cover both XR eyes.
const fade = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ color: 0x4d3b58, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false }));
fade.renderOrder = 100; fade.visible = false; scene.add(fade);
const pulse = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 48), new THREE.MeshBasicMaterial({
  color: 0xffd9ef, transparent: true, opacity: 0, depthWrite: false, toneMapped: false, side: THREE.DoubleSide
}));
pulse.renderOrder = 8;
pulse.visible = false;
scene.add(pulse);
const pulseOffset = new THREE.Vector3();
let pulseStart = 0, pulseSize = 0.1;
function startPulse(point) {
  pulseStart = elapsed;
  pulseSize = THREE.MathUtils.clamp(headPosition.distanceTo(point) * 0.028, 0.09, 0.25);
  pulseOffset.subVectors(headPosition, point).normalize().multiplyScalar(0.035);
  pulse.position.copy(point).add(pulseOffset);
  pulse.quaternion.copy(headQuaternion);
  pulse.visible = true;
}
function updatePulse() {
  if (!pulse.visible) return;
  const progress = (elapsed - pulseStart) / 0.54;
  pulse.visible = progress < 1 && !transition;
  pulse.scale.setScalar(pulseSize * (0.76 + progress * 1.38));
  pulse.material.opacity = 0.68 * Math.max(0, 1 - progress);
}
function resizeViewport() {
  const { clientWidth: width, clientHeight: height } = mount;
  if (!width || !height || renderer.xr.isPresenting) return;
  camera.aspect = width / height;
  camera.fov = THREE.MathUtils.clamp(52 + (0.90 - camera.aspect) * 42, 52, 68);
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
}
const vr = desktop.vr;
async function beginVR() {
  const configuration = { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking'] };
  const session = nativeQuest && typeof navigator.xr.offerSession === 'function'
    ? await navigator.xr.offerSession('immersive-vr', configuration)
    : await navigator.xr.requestSession('immersive-vr', configuration);
  await renderer.xr.setSession(session);
  renderer.xr.setFoveation(foveation ? 0.5 : 0);
  if (session.updateTargetFrameRate && Array.from(session.supportedFrameRates || []).includes(72)) {
    session.updateTargetFrameRate(72).catch(() => {});
  }
}
if (!nativeQuest) {
  const picker = document.querySelector('#scene-picker');
  names.forEach((name, i) => picker.add(new Option(name, i)));
  picker.addEventListener('change', () => go(Number(picker.value)));
  document.querySelector('#dwell').addEventListener('change', e => { input.dwell = e.target.checked; input.reset(); });
  document.querySelector('#simulate').addEventListener('click', () => { audio.unlock(); input.select(); });
  document.querySelector('#fps-toggle').addEventListener('change', e => { document.querySelector('#fps').hidden = !e.target.checked; });
  new ResizeObserver(resizeViewport).observe(mount);
  resizeViewport();
  if (navigator.xr) {
    navigator.xr.isSessionSupported('immersive-vr').then(supported => { vr.hidden = !supported; }).catch(() => { vr.hidden = true; });
    vr.addEventListener('click', async () => {
      audio.unlock();
      try {
        if (renderer.xr.isPresenting) await renderer.xr.getSession().end();
        else await beginVR();
      } catch { info('VR could not start', 'Open this page over HTTPS in a WebXR browser, then try Enter VR again. You can continue exploring in Desktop Mode.'); }
    });
  }
}
renderer.xr.addEventListener('sessionstart', () => {
  vrNavigation.enter(current);
  renderer.setClearAlpha(1);
  input.pointerActive = false;
  input.pauseDwellUntilAimChanges();
  ui.recenter = true;
  if (vr) vr.textContent = 'Exit VR';
  showSceneCard();
});
renderer.xr.addEventListener('sessionend', () => {
  vrNavigation.cancel();
  vrNavigation.flash = 0;
  rig.position.set(0, 0, 0);
  rig.rotation.set(0, 0, 0);
  resizeViewport();
  input.reset();
  input.centerView();
  if (vr) vr.textContent = 'Enter VR';
  showSceneCard();
});
let last = 0, fpsTime = 0, frames = 0;
scene.add(softLight);
enter(0); ready = true;
renderer.setAnimationLoop((time, frame) => {
  const frameTime = last ? (time - last) / 1000 : 0;
  const dt = Math.min(frameTime, 0.05); last = time; elapsed += dt;
  if (renderer.xr.isPresenting) {
    const rightController = input.controllers.find(c =>
      c.userData.source?.handedness === 'right' && !c.userData.source.hand && c.visible);
    vrNavigation.update(dt, frame, rightController, input.held);
    rig.updateWorldMatrix(true, false);
    renderer.xr.updateCamera(camera);
  }
  ui.update(); scene.updateMatrixWorld(true); input.update(dt);
  world.userData.animate(elapsed, dt);
  let fadeOpacity = vrNavigation.flash * 5.8;
  fade.material.color.setHex(fadeOpacity ? 0x211629 : 0x4d3b58);
  if (transition) {
    transition.time += dt;
    if (transition.time >= 0.37 && !transition.changed) { transition.changed = true; enter(transition.next); }
    fadeOpacity = 1 - THREE.MathUtils.smoothstep(Math.abs(transition.time - 0.37), 0, 0.37);
    if (transition.time >= 0.74) {
      const queued = transition.queued;
      transition = null;
      if (queued !== undefined) go(queued);
    }
  }
  fade.visible = fadeOpacity > 0;
  fade.material.opacity = fadeOpacity;
  if (fade.visible) {
    fade.position.set(0, 0, -0.12).applyQuaternion(headQuaternion).add(headPosition);
    fade.quaternion.copy(headQuaternion);
  }
  updatePulse();
  world.userData.prepare?.();
  renderer.render(scene, camera);
  if (!nativeQuest) { fpsTime += frameTime; frames++; }
  if (!nativeQuest && fpsTime >= 0.5) {
    document.querySelector('#fps').textContent = Math.round(frames / fpsTime) + ' FPS · ' + renderer.info.render.calls + ' draws';
    fpsTime = 0; frames = 0;
  }
});
if (nativeQuest) {
  beginVR().then(() => audio.unlock()).catch(error => console.error('Unable to start the Quest exhibition', error));
}




