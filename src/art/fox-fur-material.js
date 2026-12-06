import * as T from 'three';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Step 1: Compute smooth vertex normals, weld across UV seam duplicates, and run
// 3 gentle Laplacian normal-smoothing passes so sculpted clay ridges melt into soft fur
// without moving a single vertex position.
function computeSmoothWeldedNormals(geometry) {
  geometry.computeVertexNormals();
  const pos = geometry.getAttribute('position');
  const norm = geometry.getAttribute('normal');
  const idx = geometry.getIndex();
  if (!pos || !norm) return;

  const keyToGroup = new Map();
  const vertGroup = new Int32Array(pos.count);
  const groupNormals = [];

  for (let i = 0; i < pos.count; i++) {
    const key = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
    let g = keyToGroup.get(key);
    if (g === undefined) {
      g = groupNormals.length;
      keyToGroup.set(key, g);
      groupNormals.push([0, 0, 0]);
    }
    vertGroup[i] = g;
    const gn = groupNormals[g];
    gn[0] += norm.getX(i);
    gn[1] += norm.getY(i);
    gn[2] += norm.getZ(i);
  }

  const groupCount = groupNormals.length;
  for (let g = 0; g < groupCount; g++) {
    const gn = groupNormals[g];
    const len = Math.hypot(gn[0], gn[1], gn[2]) || 1;
    gn[0] /= len;
    gn[1] /= len;
    gn[2] /= len;
  }

  // Build adjacency across welded groups and run 3 Laplacian normal-relaxation passes.
  if (idx) {
    const neighbors = Array.from({ length: groupCount }, () => []);
    for (let i = 0; i < idx.count; i += 3) {
      const a = vertGroup[idx.getX(i)];
      const b = vertGroup[idx.getX(i + 1)];
      const c = vertGroup[idx.getX(i + 2)];
      if (a !== b) { neighbors[a].push(b); neighbors[b].push(a); }
      if (b !== c) { neighbors[b].push(c); neighbors[c].push(b); }
      if (c !== a) { neighbors[c].push(a); neighbors[a].push(c); }
    }

    let cur = groupNormals;
    for (let pass = 0; pass < 3; pass++) {
      const next = new Array(groupCount);
      for (let g = 0; g < groupCount; g++) {
        const nb = neighbors[g];
        let nx = cur[g][0] * 0.55;
        let ny = cur[g][1] * 0.55;
        let nz = cur[g][2] * 0.55;
        if (nb.length > 0) {
          let ax = 0, ay = 0, az = 0;
          for (let j = 0; j < nb.length; j++) {
            const n = cur[nb[j]];
            ax += n[0];
            ay += n[1];
            az += n[2];
          }
          const inv = 0.45 / nb.length;
          nx += ax * inv;
          ny += ay * inv;
          nz += az * inv;
        }
        const len = Math.hypot(nx, ny, nz) || 1;
        next[g] = [nx / len, ny / len, nz / len];
      }
      cur = next;
    }

    for (let i = 0; i < pos.count; i++) {
      const gn = cur[vertGroup[i]];
      norm.setXYZ(i, gn[0], gn[1], gn[2]);
    }
  } else {
    for (let i = 0; i < pos.count; i++) {
      const gn = groupNormals[vertGroup[i]];
      norm.setXYZ(i, gn[0], gn[1], gn[2]);
    }
  }
  norm.needsUpdate = true;
}

// Step 3: Programmatically draw fine, dense fur-strand canvases (bump + tonal detail + shell alpha).
function createProceduralFurCanvases(size = 512) {
  const rnd = mulberry32(20261127);

  // 1. Bump & tonal detail canvas (neutral grey 128 base with dense fine hair strokes).
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // 2. Shell alpha canvas (transparent base with fine, wispy semi-transparent fur tips).
  const alphaCanvas = document.createElement('canvas');
  alphaCanvas.width = alphaCanvas.height = size;
  const aCtx = alphaCanvas.getContext('2d');
  aCtx.fillStyle = '#000000';
  aCtx.fillRect(0, 0, size, size);

  const drawWrappedStroke = (ctx, x, y, dx, dy, width, style) => {
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    for (let ox = -size; ox <= size; ox += size) {
      for (let oy = -size; oy <= size; oy += size) {
        const sx = x + ox;
        const sy = y + oy;
        if (sx + dx < -24 || sx > size + 24 || sy + dy < -24 || sy > size + 24) continue;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + dx, sy + dy);
        ctx.stroke();
      }
    }
  };

  // Dense fine hair strokes aligned smoothly along the body direction (no chunky blocks).
  const strandCount = 16000;
  for (let i = 0; i < strandCount; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const len = 6 + rnd() * 13;
    const angle = (rnd() - 0.5) * 0.22;
    const dx = Math.cos(angle) * len;
    const dy = Math.sin(angle) * len;
    const width = 0.50 + rnd() * 0.65;
    const v = Math.round(90 + rnd() * 82);
    drawWrappedStroke(bCtx, x, y, dx, dy, width, `rgba(${v},${v},${v},0.32)`);
  }

  // Fine wispy hair tips for the translucent fur shell alphaMap.
  const shellStrands = 9000;
  for (let i = 0; i < shellStrands; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const len = 5 + rnd() * 10;
    const angle = (rnd() - 0.5) * 0.28;
    const dx = Math.cos(angle) * len;
    const dy = Math.sin(angle) * len;
    const width = 0.48 + rnd() * 0.55;
    const a = 0.14 + rnd() * 0.34;
    drawWrappedStroke(aCtx, x, y, dx, dy, width, `rgba(255,255,255,${a.toFixed(2)})`);
  }

  return { bumpCanvas, alphaCanvas };
}

// Blend fine fur light/dark tonal variation onto the fox's original orange albedo texture
// without shifting its hue.
function buildFurAlbedoTexture(origMap, bumpCanvas) {
  const srcImg = origMap?.image;
  const w = srcImg?.width || 512;
  const h = srcImg?.height || 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (srcImg) {
    ctx.drawImage(srcImg, 0, 0, w, h);
  } else {
    ctx.fillStyle = '#D97B2B';
    ctx.fillRect(0, 0, w, h);
  }

  // Tile fine fur tonal modulation subtly over the albedo using soft-light so the
  // original orange colour & markings stay intact while gaining fine fur-strand depth.
  const tile = Math.max(2, Math.round(w / 256));
  const pattern = ctx.createPattern(bumpCanvas, 'repeat');
  if (pattern) {
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = 0.45;
    ctx.scale(1 / tile, 1 / tile);
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, w * tile, h * tile);
    ctx.restore();
  }

  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.flipY = origMap ? origMap.flipY : false;
  tex.wrapS = origMap ? origMap.wrapS : T.RepeatWrapping;
  tex.wrapT = origMap ? origMap.wrapT : T.RepeatWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Step 4: Soften lighting exclusively on the fox:
// - Wrap dotNL so the light/dark terminator is soft and fuzzy (no hard shadow line)
// - Reduce direct sunlight intensity on the fox by 30%
// - Add gentle warm hemisphere fill so the shadow side never crushes to dark
function installSoftFoxLighting(material) {
  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    prevCompile.call(this, shader, renderer);
    if (T.ShaderChunk.lights_physical_pars_fragment) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_physical_pars_fragment>',
        T.ShaderChunk.lights_physical_pars_fragment.replace(
          'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
          'float dotNL = saturate( ( dot( geometryNormal, directLight.direction ) + 0.35 ) / 1.35 );',
        ),
      );
    }
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      /* glsl */ `
        #include <lights_fragment_end>
        // Reduce direct sunlight on the fox by 30%.
        reflectedLight.directDiffuse *= 0.70;
        reflectedLight.directSpecular *= 0.70;
        // Soft hemisphere fill so dark areas stay warm and never crush to black.
        vec3 foxWorldN = normalize((vec4(geometryNormal, 0.0) * viewMatrix).xyz);
        vec3 foxHemi = mix(vec3(0.22, 0.16, 0.13), vec3(0.32, 0.27, 0.22), 0.5 + 0.5 * foxWorldN.y);
        reflectedLight.indirectDiffuse += diffuseColor.rgb * foxHemi * 0.52;
      `,
    );
  };
  material.needsUpdate = true;
}

// Step 5: Thin translucent fur shell (~1.02x scale) covering ONLY the body and tail,
// excluding ears, nose/muzzle, and lower paws.
function createBodyTailFurShell(mesh, albedoMap, alphaMap) {
  const srcGeo = mesh.geometry;
  const pos = srcGeo.getAttribute('position');
  const norm = srcGeo.getAttribute('normal');
  const skinIndex = srcGeo.getAttribute('skinIndex');
  const skinWeight = srcGeo.getAttribute('skinWeight');
  const idx = srcGeo.getIndex();
  if (!pos || !norm || !skinIndex || !skinWeight || !idx) return null;

  const excludedBones = new Set();
  const bodyTailBones = new Set();
  mesh.skeleton.bones.forEach((bone, bi) => {
    const clean = (bone.name || '').replace(/:/g, '');
    if (
      clean === 'bone_6' ||
      clean === 'bone_7' ||
      clean === 'tripoHead_1' ||
      clean === 'tripoHead_2' ||
      clean === 'tripoHead_3'
    ) {
      excludedBones.add(bi);
    }
    if (
      clean === 'tripoRoot' ||
      clean === 'tripoSpine_0' ||
      clean === 'tripoSpine_1' ||
      clean === 'tripoSpine_2' ||
      clean === 'tripoHead_0' ||
      clean === 'bone_24' ||
      clean === 'bone_29' ||
      clean.startsWith('tripoTail_')
    ) {
      bodyTailBones.add(bi);
    }
  });

  // Per-vertex mask: 1 on body & tail, 0 on ears, nose/muzzle, and lower paws.
  const mask = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    let exclW = 0;
    let bodyW = 0;
    for (let k = 0; k < 4; k++) {
      const bi = skinIndex.getComponent(i, k);
      const w = skinWeight.getComponent(i, k);
      if (excludedBones.has(bi)) exclW += w;
      if (bodyTailBones.has(bi)) bodyW += w;
    }
    const px = pos.getX(i); // forward axis in raw GLB space (nose tip ~ +0.49)
    const py = pos.getY(i); // height in raw GLB space (0..0.58)
    if (exclW > 0.04 || px > 0.28 || py < 0.08) {
      mask[i] = 0;
      continue;
    }
    const headFade = 1 - T.MathUtils.smoothstep(px, 0.20, 0.28);
    const legFade = T.MathUtils.smoothstep(py, 0.08, 0.15);
    mask[i] = T.MathUtils.clamp(bodyW, 0, 1) * headFade * legFade;
  }

  const shellIndices = [];
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i);
    const b = idx.getX(i + 1);
    const c = idx.getX(i + 2);
    if (mask[a] > 0.15 || mask[b] > 0.15 || mask[c] > 0.15) {
      shellIndices.push(a, b, c);
    }
  }
  if (!shellIndices.length) return null;

  const shellGeo = srcGeo.clone();
  const sPos = shellGeo.getAttribute('position');
  // Extrude outward along smoothed normals (~1.02x body/tail silhouette) weighted by mask.
  const shellOffset = 0.0085;
  for (let i = 0; i < sPos.count; i++) {
    const m = mask[i];
    if (m <= 0) continue;
    sPos.setXYZ(
      i,
      sPos.getX(i) + norm.getX(i) * shellOffset * m,
      sPos.getY(i) + norm.getY(i) * shellOffset * m,
      sPos.getZ(i) + norm.getZ(i) * shellOffset * m,
    );
  }
  sPos.needsUpdate = true;
  shellGeo.setIndex(shellIndices);

  const shellMat = new T.MeshPhysicalMaterial({
    map: albedoMap,
    alphaMap,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
    flatShading: false,
    roughness: 0.72,
    metalness: 0.0,
    sheen: 1.0,
    sheenRoughness: 0.5,
    sheenColor: new T.Color('#D97B2B'),
    side: T.FrontSide,
  });
  installSoftFoxLighting(shellMat);

  const shellMesh = new T.SkinnedMesh(shellGeo, shellMat);
  shellMesh.name = 'FoxFurShell';
  shellMesh.frustumCulled = false;
  shellMesh.castShadow = false;
  shellMesh.receiveShadow = false;
  shellMesh.renderOrder = 1;
  shellMesh.bind(mesh.skeleton, mesh.bindMatrix);
  return shellMesh;
}

export function upgradeFoxFurMaterial(scene) {
  const { bumpCanvas, alphaCanvas } = createProceduralFurCanvases(512);

  const bumpMap = new T.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = T.RepeatWrapping;
  bumpMap.repeat.set(3, 3);
  bumpMap.anisotropy = 4;
  bumpMap.needsUpdate = true;

  const alphaMap = new T.CanvasTexture(alphaCanvas);
  alphaMap.wrapS = alphaMap.wrapT = T.RepeatWrapping;
  alphaMap.repeat.set(4, 4);
  alphaMap.anisotropy = 4;
  alphaMap.needsUpdate = true;

  const shellsToAdd = [];

  scene.traverse((node) => {
    if (!node.isMesh || node.name === 'FoxFurShell') return;
    if (node.material?.name === 'FoxFurCards') return;

    // Step 1: Smooth welded & relaxed vertex normals, disable flat shading.
    computeSmoothWeldedNormals(node.geometry);

    const origMat = node.material;
    const albedoMap = buildFurAlbedoTexture(origMat?.map, bumpCanvas);

    // Steps 2 & 3: MeshPhysicalMaterial with warm orange sheen + fine fur map & bumpMap.
    const furMat = new T.MeshPhysicalMaterial({
      map: albedoMap,
      bumpMap,
      bumpScale: 0.002,
      flatShading: false,
      roughness: 0.65,
      metalness: 0.0,
      sheen: 1.0,
      sheenRoughness: 0.5,
      sheenColor: new T.Color('#D97B2B'),
      side: T.FrontSide,
    });

    // Step 4: Soften direct lighting by 30%, wrap terminator, and add hemisphere fill.
    installSoftFoxLighting(furMat);
    node.material = furMat;
    if (origMat && origMat.dispose) origMat.dispose();

    // Step 5: Thin translucent fur shell on body & tail only (never ears or nose).
    if (node.isSkinnedMesh && node.skeleton) {
      const shell = createBodyTailFurShell(node, albedoMap, alphaMap);
      if (shell && node.parent) shellsToAdd.push({ parent: node.parent, shell });
    }
  });

  for (const { parent, shell } of shellsToAdd) {
    parent.add(shell);
  }
}
