/* Olli: rig 2D vectorial armado por piezas (espeja la API de window.Flynn y window.Amy).
 * Requiere cargar previamente referencias/olli/olli-assets.js (window.OLLI_META y window.OLLI_IMG).
 *
 * API pública (window.Olli):
 *   Olli.draw(ctx, x, groundY, size, pose)
 *     pose = {
 *       view: 'back' | 'front' | 'side',       // default 'back' (igual que Flynn y Amy)
 *       expr: 'normal' | 'carcajada' | 'contento' | 'pensativo' | 'sorprendido', // vista 'front'
 *       dir: -1 | 1,                           // vista 'side': -1 izq (nativo), 1 der (espejado)
 *       phase: number,                         // fase en radianes (ciclo caminar/correr)
 *       run: 0..1,                             // 0 reposo, ~0.45 caminar, 1 correr
 *       jump: 0..1, air: px,                   // salto y altura en px de pantalla
 *       crouch: 0..1, land: 0..1,              // agacharse / aterrizaje
 *       armsUp: 0..1, cheer: 0..1, wave: 0..1, // brazos arriba / festejo / saludo con palma abierta
 *       lean: -1..1, squash: number,           // inclinación / giro horizontal 2.5D
 *       shadow: boolean,                       // sombra en el suelo (default true)
 *       t: number                              // tiempo en segundos (respiración, saludo, etc.)
 *     }
 *   Olli.drawFace(ctx, cx, cy, size, expr = 'normal')
 *   Olli.ready() -> boolean
 *   Olli.onReady(callback)
 *   Olli.BODY_H, Olli.VIEWS, Olli.EXPRESSIONS, Olli.VERSION
 */
(function (root) {
  'use strict';

  const M = root.OLLI_META;
  const SRC = root.OLLI_IMG;
  if (!M || !SRC) {
    throw new Error('Olli rig: cargá olli-assets.js antes de olli-rig.js (faltan OLLI_META / OLLI_IMG).');
  }

  const IMG = {};
  const DARK_KEYS = ['thighShort', 'shin', 'shoeSide', 'upperArm', 'foreArm', 'handSide', 'sleeve'];
  const readyCallbacks = [];
  let loaded = 0;
  let total = 0;

  function notifyReady() {
    if (total > 0 && loaded === total) {
      while (readyCallbacks.length) {
        const fn = readyCallbacks.shift();
        try { fn(); } catch (_) { /* noop */ }
      }
    }
  }

  for (const k of Object.keys(SRC)) {
    total++;
    const im = new Image();
    im.onload = () => {
      if (DARK_KEYS.includes(k) && typeof document !== 'undefined') {
        const m = M[k];
        const c = document.createElement('canvas');
        c.width = m.w;
        c.height = m.h;
        const g = c.getContext('2d');
        g.drawImage(im, 0, 0, m.w, m.h);
        g.globalCompositeOperation = 'source-atop';
        g.fillStyle = 'rgba(20, 16, 40, 0.18)';
        g.fillRect(0, 0, m.w, m.h);
        IMG[k + '_d'] = c;
      }
      loaded++;
      notifyReady();
    };
    im.onerror = () => {
      loaded++;
      notifyReady();
    };
    im.src = SRC[k];
    IMG[k] = im;
  }

  const DEG = Math.PI / 180;
  const BODY_H = 1440; // altura total nativa de Olli (pelo a suela de zapatillas)
  const VIEWS = ['front', 'side', 'back'];
  const EXPRESSIONS = ['normal', 'carcajada', 'contento', 'pensativo', 'sorprendido'];
  const HEAD_BY_EXPR = {
    normal: 'headFront',
    carcajada: 'headCarcajada',
    contento: 'headContento',
    pensativo: 'headPensativo',
    sorprendido: 'headSorprendido'
  };

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function drawPiece(ctx, name, dark) {
    const im = (dark && IMG[name + '_d']) || IMG[name];
    const m = M[name];
    if (!im || !m || (im.complete === false)) return;
    ctx.drawImage(im, -m.pivot[0], -m.pivot[1], m.w, m.h);
  }

  function drawAt(ctx, name, x, y, deg, sx, sy, dark) {
    ctx.save();
    ctx.translate(x, y);
    if (deg) ctx.rotate(deg * DEG);
    if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
    drawPiece(ctx, name, dark);
    ctx.restore();
  }

  // Cinemática inversa 2 segmentos con escorzo natural (L1/L2) para conectar el brazo derecho a la barbilla en Pensativo
  function solveArmIK(shX, shY, tx, ty, elbowOutSign, L1, L2) {
    const dx = tx - shX;
    const dy = ty - shY;
    const minD = Math.abs(L1 - L2) + 2;
    const maxD = L1 + L2 - 2;
    const d = clamp(Math.hypot(dx, dy), minD, maxD);
    const base = Math.atan2(-dx, dy);
    const cosA = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const cosB = clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1);
    const shRad = base + elbowOutSign * Math.acos(cosA);
    const elRad = -elbowOutSign * (Math.PI - Math.acos(cosB));
    return { sh: shRad / DEG, el: elRad / DEG, L1, L2 };
  }

  function drawShadow(ctx, x, groundY, rx, ry) {
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
    ctx.beginPath();
    ctx.ellipse(x, groundY, Math.max(4, rx), Math.max(2, ry), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ===== VISTA DE FRENTE (incluye las 5 expresiones, saludo con palma abierta, salto y pose Pensativo con IK) =====
  function drawFront(ctx, x, groundY, size, pose) {
    const K = size / BODY_H;
    const t = pose.t || 0;
    const expr = HEAD_BY_EXPR[pose.expr] ? pose.expr : 'normal';
    const isThink = expr === 'pensativo';

    const airPx = pose.air || 0;
    const J = clamp(pose.jump || 0, 0, 1);
    const C = clamp(Math.max(pose.crouch || 0, (pose.land || 0) * 0.6), 0, 1);
    const cheer = isThink ? 0 : clamp(Math.max(pose.cheer || 0, pose.armsUp == null ? J : pose.armsUp), 0, 1);
    const wave = isThink ? 0 : clamp(pose.wave || 0, 0, 1);
    const br = Math.sin(t * 2.2);

    // Origen nativo del rig frontal: centro X = 4125, suelo Y = 1888
    const OX = 4125;
    const OY = 1888;

    let rootDx = 0;
    let rootDy = 0;
    let headDeg = 0;

    let legLDeg = 0, shinLDeg = 0, shoeLDeg = 0, legLSy = 1, shinLSy = 1;
    let legRDeg = 0, shinRDeg = 0, shoeRDeg = 0, legRSy = 1, shinRSy = 1;

    if (J > 0) {
      rootDy -= J * 64;
      legLDeg = J * 14;
      shinLDeg = -J * 24;
      shoeLDeg = J * 12;
      legRDeg = -J * 14;
      shinRDeg = J * 24;
      shoeRDeg = -J * 12;
    }
    if (C > 0) {
      rootDy += C * 68;
      legLDeg -= C * 18;
      shinLDeg += C * 26;
      shoeLDeg -= C * 8;
      legLSy = 1 - C * 0.22;
      shinLSy = 1 - C * 0.16;
      legRDeg += C * 18;
      shinRDeg -= C * 26;
      shoeRDeg += C * 8;
      legRSy = 1 - C * 0.22;
      shinRSy = 1 - C * 0.16;
    }

    let ikR = null;
    let armLDeg = 17, foreLDeg = -8, wrLDeg = -9, usePalmL = false;
    let armRDeg = -17, foreRDeg = 4, wrRDeg = 13, usePalmR = false;

    if (isThink) {
      const s = Math.sin(t * 1.8);
      headDeg = -2.0 + s * 2.2;
      rootDy += br * 3;
      armLDeg = 15; foreLDeg = -6; wrLDeg = -9;
      const hRad = headDeg * DEG;
      const dx = 4154 - 4125;
      const dy = 1204 - 1178;
      const wrx = 4125 + dx * Math.cos(hRad) - dy * Math.sin(hRad);
      const wry = 1178 + dx * Math.sin(hRad) + dy * Math.cos(hRad);
      ikR = solveArmIK(4204, 1244, wrx, wry, 1, 74, 146);
    } else if (cheer > 0) {
      const b = Math.abs(Math.sin(t * 4.4)) * cheer;
      if (J === 0) rootDy -= b * 26;
      headDeg = (J > 0 ? (J - 0.5) * 5 : Math.sin(t * 4.4) * 4) * cheer;
      armLDeg = 17 + (99 + b * 16 + J * 10) * cheer;
      foreLDeg = -8 * (1 - cheer) + (12 + b * 10) * cheer;
      wrLDeg = -9 * (1 - cheer);
      armRDeg = -17 - (99 + b * 16 + J * 10) * cheer;
      foreRDeg = 4 * (1 - cheer) + (-12 - b * 10) * cheer;
      wrRDeg = 13 * (1 - cheer);
      usePalmL = cheer > 0.35;
      usePalmR = cheer > 0.35;
    } else if (wave > 0) {
      const w = Math.sin(t * 5.2);
      rootDy += br * 4 * wave;
      headDeg = br * 2.4 * wave;
      armLDeg = 17 + (95 + w * 5) * wave;
      foreLDeg = -8 * (1 - wave) + (24 + w * 14) * wave;
      wrLDeg = -9 * (1 - wave) + (4 + w * 8) * wave;
      armRDeg = -17 - (1 + br * 2) * wave;
      foreRDeg = 4;
      wrRDeg = 13;
      usePalmL = wave > 0.35;
    } else if (expr === 'sorprendido' && pose.rest !== true) {
      rootDx = Math.sin(t * 14) * 2.5;
      rootDy -= 10;
      headDeg = Math.sin(t * 7) * 2.0;
      armLDeg = 68; foreLDeg = 42; wrLDeg = 0; usePalmL = true;
      armRDeg = -68; foreRDeg = -42; wrRDeg = 0; usePalmR = true;
    } else {
      rootDy += br * 3;
      headDeg = br * 1.4;
      armLDeg = 17 + br * 1.2;
      armRDeg = -17 - br * 1.2;
    }

    if (pose.shadow !== false) {
      const liftRatio = clamp((airPx / size) + (J * 0.16), 0, 0.5);
      drawShadow(ctx, x, groundY, size * 0.145 * (1 - liftRatio), size * 0.022);
    }

    ctx.save();
    if (pose.lean) {
      ctx.translate(x, groundY);
      ctx.rotate(pose.lean * 0.2);
      ctx.translate(-x, -groundY);
    }
    if (pose.squash != null) {
      ctx.translate(x, 0);
      ctx.scale(Math.max(0.04, pose.squash), 1);
      ctx.translate(-x, 0);
    }

    ctx.translate(x, groundY - airPx);
    ctx.scale(K, K);
    ctx.translate(-OX + rootDx, -OY + rootDy);

    // 1. Piernas
    const drawFrontLeg = (hx, hy, hipDeg, shDeg, btDeg, shoeName, lsy, ssy) => {
      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(hipDeg * DEG);
      ctx.scale(1, lsy);
      drawPiece(ctx, 'thigh');
      ctx.translate(0, 65);
      ctx.scale(1, 1 / lsy);
      ctx.rotate(shDeg * DEG);
      ctx.scale(1, ssy);
      drawPiece(ctx, 'shin');
      ctx.translate(0, 64);
      ctx.scale(1, 1 / ssy);
      ctx.rotate(btDeg * DEG);
      drawPiece(ctx, shoeName);
      ctx.restore();
    };
    drawFrontLeg(4064, 1715, legLDeg, shinLDeg, shoeLDeg, 'shoeL', legLSy, shinLSy);
    drawFrontLeg(4180, 1715, legRDeg, shinRDeg, shoeRDeg, 'shoeR', legRSy, shinRSy);

    const drawRegularArm = (shX, shY, shDeg, elDeg, wrDeg, handName) => {
      ctx.save();
      ctx.translate(shX, shY);
      ctx.rotate(shDeg * DEG);
      drawPiece(ctx, 'upperArm');
      ctx.translate(0, 114);
      ctx.rotate(elDeg * DEG);
      drawPiece(ctx, 'foreArm');
      ctx.translate(0, 114);
      ctx.rotate(wrDeg * DEG);
      drawPiece(ctx, handName);
      ctx.restore();
      // Manga corta tubular sobre el brazo superior
      drawAt(ctx, 'sleeve', shX, shY, shDeg, 1, 1);
    };

    const drawIKRightArm = (shX, shY, ik) => {
      ctx.save();
      ctx.translate(shX, shY);
      ctx.rotate(ik.sh * DEG);
      ctx.save();
      ctx.scale(1, ik.L1 / 114);
      drawPiece(ctx, 'upperArm');
      ctx.restore();
      ctx.translate(0, ik.L1);
      ctx.rotate(ik.el * DEG);
      ctx.scale(1, ik.L2 / 114);
      drawPiece(ctx, 'foreArm');
      ctx.restore();
      drawAt(ctx, 'sleeve', shX, shY, ik.sh, 1, 1);
    };

    if (isThink) {
      // Pensativo: brazo izquierdo detrás del torso, torso al centro, brazo derecho (IK) al frente, cabeza con manito encima
      drawRegularArm(4042, 1244, armLDeg, foreLDeg, wrLDeg, 'handL');
      drawAt(ctx, 'torsoFront', 4125, 1715, 0, 1, 1);
      drawIKRightArm(4204, 1244, ikR);
      drawAt(ctx, HEAD_BY_EXPR[expr], 4125, 1178, headDeg, 1, 1);
    } else {
      // Normal / Carcajada / Contento / Sorprendido: cabeza y brazos detrás del borde del cuello/hombro de la remera
      drawAt(ctx, HEAD_BY_EXPR[expr], 4125, 1178, headDeg, 1, 1);
      drawRegularArm(4042, 1244, armLDeg, foreLDeg, wrLDeg, usePalmL ? 'palmL' : 'handL');
      drawRegularArm(4204, 1244, armRDeg, foreRDeg, wrRDeg, usePalmR ? 'palmR' : 'handR');
      drawAt(ctx, 'torsoFront', 4125, 1715, 0, 1, 1);
    }

    ctx.restore();
  }

  // ===== VISTA DE PERFIL (mira a la izquierda por defecto; dir = 1 espeja a la derecha) =====
  function drawSide(ctx, x, groundY, size, pose) {
    const K = size / BODY_H;
    const dir = pose.dir || -1;
    const t = pose.t || 0;
    const run = pose.run == null ? 1 : clamp(pose.run, 0, 1);
    const ph = pose.phase != null ? pose.phase : t * (5.0 + run * 4.0);
    const airPx = pose.air || 0;
    const J = clamp(pose.jump || 0, 0, 1);
    const C = clamp(Math.max(pose.crouch || 0, (pose.land || 0) * 0.6), 0, 1);
    const up = clamp(Math.max(pose.armsUp == null ? J : pose.armsUp, pose.cheer || 0), 0, 1);
    const br = Math.sin(t * 2.4);

    // Origen nativo del rig de perfil: centro X = 3185, suelo Y = 1906
    const OX = 3185;
    const OY = 1906;

    const move = run * (1 - J) * (1 - C);
    const ampLeg = 22 + 16 * run;
    const ampArm = 20 + 22 * run;
    const bob = Math.abs(Math.cos(ph)) * (11 + 17 * run) * move + br * 3 * (1 - run) * (1 - J) - J * 42 + C * 66;
    const lean = (-2.5 - 4.5 * run) * move - J * 4 - C * 8;
    const headDeg = -lean * 0.5 + Math.sin(ph * 2 - 0.5) * (1.5 + 1.7 * run) * move + br * 1.4 * (1 - run);

    if (pose.shadow !== false) {
      const shScale = clamp(1 - (airPx / size) - Math.max(0, bob) / 260, 0.45, 1.05);
      drawShadow(ctx, x, groundY, size * 0.15 * shScale, size * 0.022);
    }

    ctx.save();
    if (pose.squash != null) {
      ctx.translate(x, 0);
      ctx.scale(Math.max(0.04, pose.squash), 1);
      ctx.translate(-x, 0);
    }
    if (dir > 0) {
      ctx.translate(x, 0);
      ctx.scale(-1, 1);
      ctx.translate(-x, 0);
    }

    ctx.translate(x, groundY - airPx);
    ctx.scale(K, K);
    ctx.translate(-OX, -OY - bob);
    if (lean) {
      ctx.translate(3185, 1520);
      ctx.rotate(lean * DEG);
      ctx.translate(-3185, -1520);
    }

    const drawSideLeg = (hipX, phaseShift, dark, idx) => {
      let hip, knee, foot;
      if (run < 0.02 && J === 0 && C === 0) {
        hip = dark ? 5 : -3;
        knee = dark ? -5 : 3;
        foot = 0;
      } else {
        const s = Math.sin(ph + phaseShift);
        const c = Math.cos(ph + phaseShift);
        const hipRun = s * ampLeg;
        const kneeRun = -Math.max(0, (14 + 22 * run) - c * (14 + 18 * run));
        const footRun = clamp(-hipRun * 0.35 - kneeRun * 0.45, -18, 20);
        const hipJ = idx === 0 ? 34 : -24;
        const kneeJ = idx === 0 ? -48 : -36;
        hip = hipRun * move + hipJ * J + 42 * C;
        knee = kneeRun * move + kneeJ * J - 74 * C;
        foot = footRun * move + (idx === 0 ? 12 : -10) * J + 32 * C;
      }
      ctx.save();
      ctx.translate(hipX, 1600);
      ctx.rotate(hip * DEG);
      // Pantorrilla y zapatilla salen desde dentro de la pierna del short móvil
      ctx.save();
      ctx.translate(0, 128);
      ctx.rotate(knee * DEG);
      ctx.save();
      ctx.scale(1, 1.25);
      drawPiece(ctx, 'shin', dark);
      ctx.restore();
      ctx.translate(0, 92);
      ctx.rotate(foot * DEG);
      drawPiece(ctx, 'shoeSide', dark);
      ctx.restore();
      drawPiece(ctx, 'thighShort', dark);
      ctx.restore();
    };

    const drawSideArm = (shX, phaseShift, dark, idx) => {
      let sh, elb;
      if (run < 0.02 && up === 0 && C === 0) {
        sh = dark ? 10 : -8;
        elb = dark ? 6 : 8;
      } else {
        const s = Math.sin(ph + phaseShift);
        const shRun = s * ampArm;
        const elbRun = (14 + 34 * run) + (run > 0.5 ? s * 22 : Math.max(0, s) * 14);
        const shUp = 110 + (idx === 0 ? 12 : -12);
        sh = shRun * move * (1 - up) + shUp * up + 16 * C * (1 - up);
        elb = elbRun * move * (1 - up) + 22 * up + 34 * C * (1 - up);
      }
      ctx.save();
      ctx.translate(shX, 1255);
      ctx.rotate(sh * DEG);
      drawPiece(ctx, 'upperArm', dark);
      ctx.translate(0, 114);
      ctx.rotate(elb * DEG);
      drawPiece(ctx, 'foreArm', dark);
      ctx.translate(0, 114);
      drawPiece(ctx, 'handSide', dark);
      ctx.restore();
      drawAt(ctx, 'sleeve', shX, 1255, sh, 1, 1, dark);
    };

    // Orden de capas de perfil (fondo -> frente)
    drawSideLeg(run < 0.02 ? 3174 : 3176, Math.PI, true, 1);
    drawSideArm(3194, 0, true, 1);
    drawAt(ctx, 'headSide', 3230, 1178, headDeg, 1, 1);
    drawAt(ctx, 'torsoSide', 3185, 1600, 0, 1, 1);
    drawSideLeg(run < 0.02 ? 3190 : 3188, 0, false, 0);
    drawSideArm(run < 0.02 ? 3216 : 3214, Math.PI, false, 0);

    ctx.restore();
  }

  // ===== VISTA DE ESPALDA (carrera limpia aprobada, salto y agacharse) =====
  function drawBack(ctx, x, groundY, size, pose) {
    const K = size / BODY_H;
    const t = pose.t || 0;
    const run = pose.run == null ? 1 : clamp(pose.run, 0, 1);
    const ph = pose.phase != null ? pose.phase : t * (3.2 + run * 5.3);
    const airPx = pose.air || 0;
    const J = clamp(pose.jump || 0, 0, 1);
    const C = clamp(Math.max(pose.crouch || 0, (pose.land || 0) * 0.6), 0, 1);
    const up = clamp(Math.max(pose.armsUp == null ? J : pose.armsUp, pose.cheer || 0), 0, 1);
    const br = Math.sin(t * 2.4);

    // Origen nativo del rig de espalda: centro X = 5174, suelo Y = 1895
    const OX = 5174;
    const OY = 1895;

    const move = run * (1 - J) * (1 - C);
    const bob = Math.abs(Math.cos(ph)) * 22 * move + br * 2 * (1 - run) * (1 - J) - J * 52 + C * 68;
    const sway = Math.sin(ph) * 14 * move;
    const liftL = Math.pow(Math.max(0, Math.sin(ph)), 0.8) * move;
    const liftR = Math.pow(Math.max(0, -Math.sin(ph)), 0.8) * move;
    const headDeg = Math.sin(ph) * 2.5 * move;

    if (pose.shadow !== false) {
      const shScale = clamp(1 - (airPx / size) - Math.max(0, bob) / 160, 0.45, 1.05);
      drawShadow(ctx, x + sway * 0.5 * K, groundY, size * 0.145 * shScale, size * 0.021);
    }

    ctx.save();
    if (pose.lean) {
      ctx.translate(x, groundY);
      ctx.rotate(pose.lean * 0.2);
      ctx.translate(-x, -groundY);
    }
    if (pose.squash != null) {
      ctx.translate(x, 0);
      ctx.scale(Math.max(0.04, pose.squash), 1);
      ctx.translate(-x, 0);
    }

    ctx.translate(x, groundY - airPx);
    ctx.scale(K, K);
    ctx.translate(-OX + sway, -OY - bob);

    const drawBackLeg = (hx, hy, sideSign, lift, shoeName) => {
      const hipDeg = sideSign * (-lift * 8) + sideSign * (J * -14 + C * 22);
      const lsy = 1 - 0.22 * lift - 0.22 * J - 0.26 * C;
      const ssy = 1 - 0.45 * lift - 0.35 * J - 0.22 * C;
      const bsy = 1 + 0.40 * lift;
      const bDeg = sideSign * (lift * 6);
      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(hipDeg * DEG);
      ctx.scale(1, lsy);
      drawPiece(ctx, 'thigh');
      ctx.translate(0, 65);
      ctx.scale(1, ssy);
      drawPiece(ctx, 'shin');
      ctx.translate(0, 64);
      ctx.rotate(bDeg * DEG);
      ctx.scale(1, bsy);
      drawPiece(ctx, shoeName);
      ctx.restore();
    };
    drawBackLeg(5118, 1715, -1, liftL, 'shoeBackL');
    drawBackLeg(5234, 1715, 1, liftR, 'shoeBackR');

    // Cabeza de espalda detrás del cuello de la remera
    drawAt(ctx, 'headBack', 5174, 1178, headDeg, 1, 1);

    const drawBackArm = (shX, shY, sideSign, oppLift, handName) => {
      const baseSh = sideSign * -16;
      const runSh = sideSign * -(18 + oppLift * 18);
      const baseEl = sideSign * 6;
      const runEl = sideSign * (6 - oppLift * 26);
      const shDeg = (baseSh * (1 - move) + runSh * move) * (1 - up) + sideSign * -124 * up;
      const elDeg = (baseEl * (1 - move) + runEl * move) * (1 - up) + sideSign * -16 * up;
      const wrDeg = sideSign * 10 * (1 - up);
      ctx.save();
      ctx.translate(shX, shY);
      ctx.rotate(shDeg * DEG);
      drawPiece(ctx, 'upperArm');
      ctx.translate(0, 114);
      ctx.rotate(elDeg * DEG);
      drawPiece(ctx, 'foreArm');
      ctx.translate(0, 114);
      ctx.rotate(wrDeg * DEG);
      drawPiece(ctx, handName);
      ctx.restore();
      drawAt(ctx, 'sleeve', shX, shY, shDeg, 1, 1);
    };
    drawBackArm(5092, 1244, -1, liftR, 'handL');
    drawBackArm(5256, 1244, 1, liftL, 'handR');

    drawAt(ctx, 'torsoBack', 5174, 1715, 0, 1, 1);

    ctx.restore();
  }

  function draw(ctx, x, groundY, size, pose) {
    const p = pose || {};
    if (p.view === 'side') return drawSide(ctx, x, groundY, size, p);
    if (p.view === 'front') return drawFront(ctx, x, groundY, size, p);
    return drawBack(ctx, x, groundY, size, p);
  }

  function drawFace(ctx, cx, cy, size, expr) {
    const key = HEAD_BY_EXPR[expr] || 'headFront';
    const im = IMG[key];
    const m = M[key];
    if (!im || !m || (im.complete === false)) return;
    const k = size / Math.max(m.w, m.h);
    const w = m.w * k;
    const h = m.h * k;
    ctx.drawImage(im, cx - w / 2, cy - h / 2, w, h);
  }

  function ready() {
    return total > 0 && loaded === total;
  }

  function onReady(fn) {
    if (typeof fn !== 'function') return;
    if (ready()) fn();
    else readyCallbacks.push(fn);
  }

  root.Olli = {
    draw,
    drawFace,
    ready,
    onReady,
    BODY_H,
    VIEWS,
    EXPRESSIONS,
    VERSION: '1.0.0'
  };
})(typeof window !== 'undefined' ? window : globalThis);
