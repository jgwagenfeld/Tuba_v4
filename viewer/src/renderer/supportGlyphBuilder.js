import * as THREE from "three";
import { contactRecords, contactObjectId, contactForceMaxima, CONTACT_COLORS } from "../contactReview.js";
import { prescribedDisplacementText, SUPPORT_GROUND_COLOR, supportPartColors } from "../supportGlyphs.js";
import { sceneStage } from "../workflowState.js";
import { getUnitSystem } from "../units.js";
import { getActiveResultState } from "../resultReview.js";
import { supportBlockedDofs } from "../supports.js";
import {
  PICK_PRIORITY_ANNOTATION,
  centerOfBounds,
  positiveNumber,
  readPoint,
  sizeOfBounds
} from "./bounds.js";
import {
  createFrictionBadgeSprite,
  createLoadBadgeSprite,
  measuredWithoutLabels
} from "./valueLabels.js";

// A right-hand-rule arc about local +Y with its arrowhead: the moment vectors'
// rotation mark, also drawn for a prescribed rotation.
export function rotationArc(radius, tubeRadius, headRadius, headLength, material) {
  const arcStart = -Math.PI / 4;
  const arcSweep = Math.PI * 1.5;
  const points = Array.from({ length: 33 }, (_, index) => {
    const angle = arcStart + arcSweep * index / 32;
    return new THREE.Vector3(radius * Math.cos(angle), 0, -radius * Math.sin(angle));
  });
  const arc = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 32, tubeRadius, 10, false), material);
  const endAngle = arcStart + arcSweep;
  const tangent = new THREE.Vector3(-Math.sin(endAngle), 0, -Math.cos(endAngle)).normalize();
  const head = new THREE.Mesh(new THREE.ConeGeometry(headRadius, headLength, 16), material.clone());
  head.position.copy(points.at(-1)).addScaledVector(tangent, headLength / 2);
  head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent);
  return [arc, head];
}

export function createSupportGlyph(asset, config, format, point, state) {
  const requestedType = String(config.support_type ?? "custom").toLowerCase();
  const supportType = requestedType === "fixed" ? "anchor" : requestedType;
  const sceneSize = sizeOfBounds(state?.bounds ?? asset.bounds);
  const span = Math.max(sceneSize.x, sceneSize.y, sceneSize.z);
  // radius_m on a support asset is the radius of the pipe the support clamps
  // (builders/_objects.py writes max(attached_radii)), not a glyph size. Taking
  // it as the size drew every restraint flush with the pipe wall, where a 50%
  // opaque mark is invisible. The pipe sets the size now - the glyph must clear
  // the pipe it marks - and the span is only a small floor for unpiped nodes and
  // hairline members. At 1.8% of the span (capped 0.3 m) the span term won
  // everywhere: an 80 mm pipe on a 10 m tower got a restraint star 1.1 m across.
  const fitted = Math.max(
    (positiveNumber(config.radius_m) ?? 0) * 1.5,
    THREE.MathUtils.clamp(span * 0.006, 0.03, 0.1)
  );
  // A support that acts through a rigid patch on a small solid draws no larger
  // than that patch (body_extent_m): the glyph reaches about 3 * size each way.
  const bodyExtent = positiveNumber(config.body_extent_m);
  const size = bodyExtent ? Math.min(fitted, bodyExtent / 6) : fitted;
  // One definition of the support glyph's vocabulary, shared with the viewport
  // key: a colour changed here and not there used to leave the key naming a mark
  // that was no longer on screen. Coloured by role in Build, one neutral in
  // Review, where hue belongs to the results (supportGlyphs.js).
  const colors = supportPartColors(sceneStage(state ?? {}));
  const restraintMaterial = supportMaterial(colors.restraint, { part: "restraint" });
  const springMaterial = supportMaterial(colors.spring, { part: "spring" });
  const displacementMaterial = supportMaterial(colors.prescribed, {
    part: "prescribed",
    // Hollow, where a restraint is solid. A prescribed movement and a restraint
    // are both cones on the same axis, so fill is the half of shape that the
    // primitive geometry cannot express - and the key names it.
    wireframe: true,
    opacity: 0.9
  });
  const glyph = new THREE.Group();
  glyph.name = asset.id;
  glyph.position.copy(point);
  glyph.renderOrder = 20;
  glyph.userData.supportGlyph = "dof";
  glyph.userData.pickPriority = PICK_PRIORITY_ANNOTATION;
  glyph.userData.supportType = supportType;
  // Second channel: what the restraint acts against. Geometry, not color -
  // in Build, color already says which role a part plays.
  glyph.userData.supportAttachment = config.attached_to ? "attached" : "ground";

  const mesh = (geometry, role, material, position = null) => {
    const child = new THREE.Mesh(geometry, material);
    if (position) child.position.copy(position);
    child.userData.supportPart = role;
    glyph.add(child);
    return child;
  };

  const axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
  const blocked = supportBlockedDofs(config);
  if (blocked.every(Boolean)) {
    mesh(new THREE.BoxGeometry(size * 2, size * 2, size * 2), "fixed-block", restraintMaterial);
  } else {
    for (let index = 0; index < 3; index += 1) {
      if (!blocked[index]) continue;
      for (const side of [-1, 1]) {
        const axis = axes[index];
        const cone = mesh(
          new THREE.ConeGeometry(size, size * 2, 24),
          "restraint-cone",
          restraintMaterial,
          axis.clone().multiplyScalar(side * size * 2)
        );
        cone.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          axis.clone().multiplyScalar(-side)
        );
        cone.userData.supportAxis = index;
        cone.userData.supportSide = side;
      }
    }
    for (let index = 3; index < 6; index += 1) {
      if (!blocked[index]) continue;
      const rotation = mesh(
        new THREE.TorusGeometry(size * 0.85, size * 0.18, 8, 24),
        "restraint-rotation",
        restraintMaterial
      );
      rotation.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axes[index - 3]);
      rotation.userData.supportAxis = index;
    }
  }

  const stiffness = Array.isArray(config.stiffness_matrix) ? config.stiffness_matrix.map(Number) : [];
  for (let index = 0; index < 3; index += 1) {
    if (!Number.isFinite(stiffness[index]) || Math.abs(stiffness[index]) <= 0) continue;
    addSupportSpringCoil(mesh, axes[index], size, springMaterial, index);
  }
  if (stiffness.length === 0 && Number.isFinite(Number(config.stiffness)) && Math.abs(Number(config.stiffness)) > 0) {
    const direction = readPoint(config.direction);
    if (direction?.lengthSq() > 1e-12) {
      addSupportSpringCoil(mesh, direction.normalize(), size, springMaterial, "direction");
    }
  }
  for (let index = 3; index < 6; index += 1) {
    if (!Number.isFinite(stiffness[index]) || Math.abs(stiffness[index]) <= 0) continue;
    const rotation = mesh(
      new THREE.TorusGeometry(size * 1.25, size * 0.22, 8, 24),
      "spring-rotation",
      springMaterial
    );
    rotation.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axes[index - 3]);
    rotation.userData.supportAxis = index;
  }

  // Three or six components (DX..DRZ). Any non-zero one is a prescribed
  // movement, however small: a 0.5 µm settlement or a rotation-only support
  // used to get no mark at all, because only the translation length was read.
  const imposedValues = (Array.isArray(config.imposed_displacement) ? config.imposed_displacement : [])
    .slice(0, 6).map((value) => (Number.isFinite(Number(value)) ? Number(value) : 0));
  const translation = new THREE.Vector3(...[0, 1, 2].map((index) => imposedValues[index] ?? 0));
  const rotationVector = new THREE.Vector3(...[3, 4, 5].map((index) => imposedValues[index] ?? 0));
  const moves = (vector) => vector.x !== 0 || vector.y !== 0 || vector.z !== 0;
  // Scaled before normalising, so a value whose square underflows still has a
  // direction.
  const unit = (vector) => vector.divideScalar(Math.max(Math.abs(vector.x), Math.abs(vector.y), Math.abs(vector.z))).normalize();
  // Clear of the restraint and spring marks: drawn from the node, the hollow
  // cone sat inside the anchor block (or the cones on its own axis) of a
  // support that also holds every DOF, which is the common prescribed case.
  // Restraint cones reach 3 * size and spring rings 3.5 * size, so the mark
  // starts just past them and a stroked shaft ties it back to the node.
  const start = glyph.children.length > 0 ? size * 3.8 : 0;
  const shaftTo = (direction) => {
    if (start <= 0) return;
    const shaft = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), direction.clone().multiplyScalar(start)]),
      new THREE.LineBasicMaterial({ color: displacementMaterial.color, transparent: true, opacity: 0.9, userData: { supportPart: "prescribed" } })
    );
    shaft.userData.supportPart = "prescribed-shaft";
    glyph.add(shaft);
  };
  let badgeDirection = null;
  if (moves(translation)) {
    const direction = unit(translation);
    badgeDirection = direction;
    const displacement = mesh(
      new THREE.ConeGeometry(size, size * 3, 24),
      "prescribed-displacement",
      displacementMaterial,
      direction.clone().multiplyScalar(start + size * 1.5)
    );
    displacement.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
    shaftTo(direction);
  }
  if (moves(rotationVector)) {
    // The moment vectors' right-hand-rule arc, about the rotation axis, hollow
    // like the cone. Its own mark, so a rotation-only support is not bare.
    const axis = unit(rotationVector);
    badgeDirection ??= axis;
    const turn = new THREE.Group();
    turn.add(...rotationArc(size * 1.2, size * 0.08, size * 0.3, size * 0.7, displacementMaterial));
    turn.position.copy(axis.clone().multiplyScalar(start + size * 1.5));
    turn.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
    turn.userData.supportPart = "prescribed-rotation";
    glyph.add(turn);
    if (!moves(translation)) shaftTo(axis);
  }
  if (badgeDirection) {
    // "ΔZ = 80 mm · ΔRZ = 0.01 rad": every non-zero component.
    const badgeText = prescribedDisplacementText(config, getUnitSystem(state));
    const badge = badgeText
      ? createLoadBadgeSprite(badgeText, badgeDirection.clone().multiplyScalar(start + size * 4.4), state, "prescribed")
      : null;
    if (badge) glyph.add(badge);
  }

  const mu = Number(config.friction_coefficient);
  const hasFriction = Number.isFinite(mu) && mu > 0;
  const isRest = supportType === "rest";

  if (isRest && (hasFriction || config.attached_to || config.normal_stiffness != null)) {
    const rawNormal = readPoint(config.contact_normal ?? config.direction) ?? new THREE.Vector3(0, 0, 1);
    const normal = rawNormal.lengthSq() > 1e-12 ? rawNormal.clone().normalize() : new THREE.Vector3(0, 0, 1);
    const normalAxis = Math.abs(normal.z) >= 0.8 ? 2 : (Math.abs(normal.y) >= 0.8 ? 1 : 0);

    let contactStatus = null;
    let contactOverLimit = false;
    if (state) {
      const records = contactRecords(state);
      const key = config.support_id ?? config.id ?? asset.id?.split(":").pop();
      const contactRecord = records[key];
      if (contactRecord) {
        contactStatus = contactRecord.status;
        contactOverLimit = Number(contactRecord.utilization) > 1.001;
      }
    }

    const padWidth = size * 2.2;
    const padLength = size * 2.6;
    const padThickness = size * 0.16;

    const pipeRadius = positiveNumber(config.radius_m) ?? (size * 0.7);
    const padPos = normal.clone().multiplyScalar(-pipeRadius - padThickness / 2);
    const padRot = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);

    // Utilization past the friction limit outranks the status colour: the shoe
    // is over its Coulomb envelope whatever the state word says.
    let padColor = hasFriction ? 0xd97706 : 0xdaa520;
    if (contactOverLimit) padColor = 0xdc2626;
    else if (contactStatus === "sticking") padColor = 0x2563eb;
    else if (contactStatus === "sliding") padColor = 0x0f766e;
    else if (contactStatus === "open") padColor = 0x64748b;

    const padMaterial = new THREE.MeshStandardMaterial({
      color: padColor,
      roughness: 0.35,
      metalness: 0.25,
      depthTest: true,
      transparent: contactStatus === "open",
      opacity: contactStatus === "open" ? 0.45 : 0.95
    });

    const padMesh = mesh(
      new THREE.BoxGeometry(padWidth, padLength, padThickness),
      "contact-shoe-pad",
      padMaterial,
      padPos
    );
    padMesh.quaternion.copy(padRot);
    padMesh.userData.supportAxis = normalAxis;

    const edgeColor = contactOverLimit ? 0xfca5a5 :
                      contactStatus === "sticking" ? 0x93c5fd :
                      contactStatus === "sliding" ? 0x5eead4 :
                      contactStatus === "open" ? 0x94a3b8 :
                      (hasFriction ? 0xfef3c7 : 0xffffff);
    const padEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(padWidth, padLength, padThickness)),
      new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: 0.85 })
    );
    padMesh.add(padEdges);

    const halfW = padWidth * 0.36;
    const halfL = padLength * 0.36;
    const guideTop = padThickness / 2 + 0.001;
    const guideGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-halfW, 0, guideTop), new THREE.Vector3(halfW, 0, guideTop),
      new THREE.Vector3(0, -halfL, guideTop), new THREE.Vector3(0, halfL, guideTop)
    ]);
    const guideLines = new THREE.LineSegments(
      guideGeo,
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 })
    );
    guideLines.name = "sliding-plane-guides";
    padMesh.add(guideLines);

    if (hasFriction) {
      let badgeText = `μ = ${mu.toFixed(2)}`;
      const icon = contactStatus ? (contactStatus === "sticking" ? "■" : (contactStatus === "sliding" ? "➜" : "○")) : null;
      if (icon) badgeText = `${icon} ${badgeText}`;
      const refTangent = Math.abs(normal.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const tangent = new THREE.Vector3().crossVectors(normal, refTangent).normalize();
      const badgePos = padPos.clone().add(tangent.multiplyScalar(padWidth * 0.85));
      const badgeSprite = createFrictionBadgeSprite(badgeText, badgePos, state, contactStatus, contactOverLimit);
      if (badgeSprite) {
        glyph.add(badgeSprite);
      }
      // The sticking/sliding/open icon is a Code_Aster result, not an authored
      // value, so Show values must not take it off screen with the μ. One
      // sprite cannot drop half its text, so the icon alone stands in for the
      // badge while values are hidden (applyValueLabelVisibility).
      const stateSprite = icon ? createFrictionBadgeSprite(icon, badgePos, state, contactStatus, contactOverLimit) : null;
      if (stateSprite) {
        stateSprite.userData.supportPart = "friction-state";
        stateSprite.visible = false;
        glyph.add(stateSprite);
      }
    }
  }

  if (!config.attached_to) {
    // Grounded: a hatch plate hugging the glyph's underside in -Z (Tuba is
    // Z-up). Measured off the parts, not a fixed offset, so an anchor cube
    // and a rest's cones both get a plate that reads as attached to them.
    // Attached supports skip it - their dashed P->A link says where they go.
    glyph.updateMatrixWorld(true);
    const drawn = measuredWithoutLabels([glyph], () => new THREE.Box3().setFromObject(glyph));
    const under = Number.isFinite(drawn.min.z) ? drawn.min.z - glyph.position.z : -size;
    const thickness = size * 0.18;
    const plate = mesh(
      new THREE.BoxGeometry(size * 2.4, size * 2.4, thickness),
      "ground-hatch",
      supportMaterial(SUPPORT_GROUND_COLOR),
      new THREE.Vector3(0, 0, under - size * 0.12 - thickness / 2)
    );
    plate.userData.supportAxis = 2;
  }
  return { format, object: glyph };
}

// Shaded 3D support hardware so cones, anchor blocks, coils and ground plates
// read with real volume rather than flat unlit silhouettes, while keeping
// semi-transparency so the pipe node stays readable inside the glyph.
function supportMaterial(color, { part = null, transparent = true, opacity = 0.85, wireframe = false } = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    depthTest: true,
    depthWrite: false,
    envMapIntensity: 0.5,
    metalness: 0.16,
    opacity,
    roughness: 0.42,
    transparent,
    wireframe,
    // applySupportStage recolours by this when the stage moves without a rebuild.
    userData: part ? { supportPart: part } : {}
  });
}

// A stage move with no bundle change - a studio with nothing solved shows the
// build bundle in both stages - keeps the graph, so the support colours follow
// the stage here instead of through a rebuild.
export function applySupportStage(graph, stage) {
  if (graph.supportStage === stage) return;
  graph.supportStage = stage;
  const colors = supportPartColors(stage);
  graph.root.traverse((part) => {
    const role = part.material?.userData?.supportPart;
    if (role) part.material.color.set(colors[role]);
  });
}

// The textbook spring-support symbol: a coil from the node out along the
// spring's axis, standing on a seat. Four stacked rings read as nothing in
// particular. It runs to the negative side - down for a vertical spring, onto
// the ground plate - and ends inside the 3.8 * size the prescribed mark keeps
// clear.
function addSupportSpringCoil(mesh, axis, size, material, supportAxis) {
  const turns = 4;
  const radius = size * 0.55;
  const from = size * 0.9;
  const to = size * 3.1;
  const steps = turns * 16;
  const points = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -from, 0)];
  for (let step = 0; step <= steps; step += 1) {
    const angle = (step / steps) * turns * Math.PI * 2;
    points.push(new THREE.Vector3(radius * Math.cos(angle), -(from + (to - from) * step / steps), radius * Math.sin(angle)));
  }
  points.push(new THREE.Vector3(0, -to, 0));
  const toAxis = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
  const coil = mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), steps * 2, size * 0.09, 6, false).applyQuaternion(toAxis),
    "spring-coil",
    material
  );
  coil.userData.supportAxis = supportAxis;
  const seat = mesh(
    new THREE.CylinderGeometry(radius * 1.35, radius * 1.35, size * 0.14, 20).translate(0, -to - size * 0.07, 0).applyQuaternion(toAxis),
    "spring-seat",
    material
  );
  seat.userData.supportAxis = supportAxis;
}

export function addContactMarkers(root, state) {
  // Contact marks are solver output, so they answer to the result layers the
  // Build preset drops. Their supporting object is design (a visible shoe), so
  // without this gate a Build view kept drawing solved contact arrows over a
  // scene whose result layers were all off.
  const resultOverlayId = getActiveResultState(state)?.overlay?.id;
  if (resultOverlayId && Array.isArray(state.visibleOverlayIds) && !state.visibleOverlayIds.includes(resultOverlayId)) {
    return;
  }
  const maxima = contactForceMaxima(state);
  const span = sizeOfBounds(state.bounds);
  const size = Math.max(span.x, span.y, span.z, 1) * 0.025;
  for (const contact of Object.values(contactRecords(state))) {
    const objectId = contactObjectId(state, contact.support_id);
    if (!(state.visibleObjectIds ?? []).includes(objectId)) continue;
    const object = (state.objects ?? []).find((o) => o.id === objectId);
    const asset = (state.geometryAssets ?? []).find((a) => a.id === object?.geometry_asset_id);
    if (!asset) continue;
    const payload = (state.geometryPayloads ?? []).find((p) => p.asset_id === asset.id);
    const config = { ...asset.generation_config, ...payload?.generation_config };
    const location = readPoint(config.point ?? config.location) ?? centerOfBounds(asset.bounds);
    if (!location) continue;
    const group = new THREE.Group(); group.position.copy(location);
    group.userData = { objectIds: [objectId], format: "vector", contactStatus: contact.status, pickPriority: PICK_PRIORITY_ANNOTATION };
    const color = contact.utilization > 1.001 ? 0xdc2626 : CONTACT_COLORS[contact.status] ?? CONTACT_COLORS.indeterminate;
    const material = new THREE.MeshBasicMaterial({ color, depthTest: false });
    // Sticking is the resting state, and the shoe already says so twice: its pad
    // is painted blue and the mu badge carries the filled-square symbol. A cube
    // for the norm was the largest mark on the model. Only the states that need
    // saying - lift-off, slide, an indeterminate solve - get a glyph.
    let marker = null;
    if (contact.status === "open") marker = new THREE.Mesh(new THREE.TorusGeometry(size * 0.45, size * 0.08, 8, 24), material);
    else if (contact.status === "sliding") marker = new THREE.ArrowHelper(new THREE.Vector3(...contact.tangential_force).normalize(), new THREE.Vector3(), size, color, size * 0.5, size * 0.35);
    else if (contact.status !== "sticking") {
      marker = new THREE.Group();
      marker.add(new THREE.Mesh(new THREE.TorusGeometry(size * 0.3, size * 0.07, 8, 16, Math.PI * 1.5), material));
      const point = new THREE.Mesh(new THREE.SphereGeometry(size * 0.08, 8, 8), material); point.position.y = -size * 0.45; marker.add(point);
    }
    if (marker) group.add(marker);
    for (const [quantity, vector, color] of [["normal", contact.normal.map((v) => v * contact.normal_force), 0x2563eb], ["tangential", contact.tangential_force, 0x0f766e]]) {
      const direction = new THREE.Vector3(...vector); const force = direction.length();
      if (state.contactArrows?.[quantity] === false || !(force > 0) || !(maxima[quantity] > 0)) continue;
      // Capped length with a shaded 3D shaft + cone so normal/tangential forces
      // remain legible without 1px WebGL hairlines or arrows shooting off-frame.
      const arrowLength = size * (0.7 + 4.8 * (force / maxima[quantity]));
      const arrow = createContactForceArrow(direction.normalize(), arrowLength, color, size);
      arrow.userData.contactForce = quantity; group.add(arrow);
    }
    group.traverse((child) => { child.userData.objectIds = [objectId]; child.userData.primaryObjectId = objectId; child.userData.pickPriority = PICK_PRIORITY_ANNOTATION; child.renderOrder = 30; });
    root.add(group);
  }
}

function createContactForceArrow(unitDirection, length, color, refSize) {
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), unitDirection);
  const headLength = Math.min(length * 0.28, refSize * 1.15);
  const headRadius = Math.min(headLength * 0.36, refSize * 0.34);
  const shaftRadius = Math.max(headRadius * 0.28, refSize * 0.075);
  const shaftLength = Math.max(length - headLength, 1e-4);
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.38, metalness: 0.14, envMapIntensity: 0.5 });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(shaftRadius, shaftRadius, shaftLength, 10), mat);
  shaft.position.y = shaftLength / 2;
  const head = new THREE.Mesh(new THREE.ConeGeometry(headRadius, headLength, 14), mat);
  head.position.y = shaftLength + headLength / 2;
  body.add(shaft, head);
  group.add(body);
  group.line = shaft;
  group.cone = head;
  return group;
}
