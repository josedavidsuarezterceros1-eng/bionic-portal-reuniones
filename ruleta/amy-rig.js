/* Amy: rig 2D vectorial armado por piezas (espeja la API de window.Flynn).
 * Requiere cargar previamente referencias/amy/amy-assets.js (window.AMY_META y window.AMY_IMG).
 *
 * API pública (window.Amy):
 *   Amy.draw(ctx, x, groundY, size, pose)
 *     pose = {
 *       view: 'back' | 'front' | 'side',       // default 'back' (igual que Flynn)
 *       expr: 'normal' | 'feliz' | 'timida' | 'asustada' | 'triste', // vista 'front'
 *       dir: -1 | 1,                           // vista 'side': -1 izq (nativo), 1 der (espejado)
 *       phase: number,                         // fase en radianes (ciclo caminar/correr)
 *       run: 0..1,                             // 0 reposo, ~0.5 caminar, 1 correr
 *       jump: 0..1, air: px,                   // salto y altura en px de pantalla
 *       crouch: 0..1, land: 0..1,              // agacharse / aterrizaje
 *       armsUp: 0..1, cheer: 0..1, wave: 0..1, // brazos arriba / festejo / saludo con palma abierta
 *       lean: -1..1, squash: number,           // inclinación / giro horizontal 2.5D
 *       shadow: boolean,                       // sombra en el suelo (default true)
 *       t: number                              // tiempo en segundos (respiración, saludo, bufanda)
 *     }
 *   Amy.drawFace(ctx, cx, cy, size, expr = 'normal')
 *   Amy.ready() -> boolean
 *   Amy.onReady(callback)
 *   Amy.BODY_H, Amy.VIEWS, Amy.EXPRESSIONS, Amy.VERSION
 */
(function (root) {
  'use strict';

  const M = root.AMY_META;
  const SRC = root.AMY_IMG;
  if (!M || !SRC) {
    throw new Error('Amy rig: cargá amy-assets.js antes de amy-rig.js (faltan AMY_META / AMY_IMG).');
  }

  const IMG = {};
  const DARK_KEYS = ['thigh', 'shin', 'bootSide', 'upperArm', 'foreArm', 'handSide'];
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
        g.fillStyle = 'rgba(25, 18, 50, 0.16)';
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
  const BODY_H = 1610; // altura total nativa de Amy (pelo a suela de botas)
  const VIEWS = ['front', 'side', 'back'];
  const EXPRESSIONS = ['normal', 'feliz', 'timida', 'asustada', 'triste'];
  const HEAD_BY_EXPR = {
    normal: 'headFront',
    feliz: 'headFeliz',
    timida: 'headTimida',
    asustada: 'headAsustada',
    triste: 'headTriste'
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

  // Cinemática inversa 2 segmentos (admite L1/L2 con escorzo) para conectar puños con las muñecas de Tímida y Asustada
  function solveArmIK(shX, shY, tx, ty, elbowOutSign, L1, L2) {
    const dx = tx - shX;
    const dy = ty - shY;
    const minD = Math.abs(L1 - L2) + 2;
    const maxD = L1 + L2 - 2;
    const d = clamp(Math.hypot(dx, dy), minD, maxD);
    const base = Math.atan2(-dx, dy);
    const cosA = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const cosB = clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1);
    const angA = Math.acos(cosA);
    const angB = Math.acos(cosB);
    const shRad = base + elbowOutSign * angA;
    const elRad = -elbowOutSign * (Math.PI - angB);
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

  // ===== VISTA DE FRENTE (incluye las 5 expresiones faciales, saludo con palma abierta y salto) =====
  function drawFront(ctx, x, groundY, size, pose) {
    const K = size / BODY_H;
    const t = pose.t || 0;
    const expr = HEAD_BY_EXPR[pose.expr] ? pose.expr : 'normal';
    const handsOnFace = expr === 'timida' || expr === 'asustada';

    const airPx = pose.air || 0;
    const J = clamp(pose.jump || 0, 0, 1);
    const C = clamp(Math.max(pose.crouch || 0, (pose.land || 0) * 0.6), 0, 1);
    const cheer = clamp(Math.max(pose.cheer || 0, pose.armsUp == null ? J : pose.armsUp), 0, 1);
    const wave = handsOnFace ? 0 : clamp(pose.wave || 0, 0, 1);
    const br = Math.sin(t * 2.2);

    // Origen nativo del rig frontal: centro X = 4012, suelo Y = 1898
    const OX = 4012;
    const OY = 1898;

    let rootDx = 0;
    let rootDy = 0;
    let headDeg = 0;
    let headDy = 0;
    let scarfDeg = 0;

    let legLDeg = -2, shinLDeg = 0, bootLDeg = 2, legLSy = 1, shinLSy = 1;
    let legRDeg = 2, shinRDeg = 0, bootRDeg = -2, legRSy = 1, shinRSy = 1;

    // Piernas: salto y agacharse
    if (J > 0) {
      rootDy -= J * 65;
      legLDeg = -2 + J * 22;
      shinLDeg = -J * 32;
      bootLDeg = 2 + J * 12;
      legRDeg = 2 - J * 22;
      shinRDeg = J * 32;
      bootRDeg = -2 - J * 12;
    }
    if (C > 0) {
      rootDy += C * 88;
      legLDeg -= C * 26;
      shinLDeg += C * 36;
      bootLDeg -= C * 10;
      legLSy = 1 - C * 0.22;
      shinLSy = 1 - C * 0.16;
      legRDeg += C * 26;
      shinRDeg -= C * 36;
      bootRDeg += C * 10;
      legRSy = 1 - C * 0.22;
      shinRSy = 1 - C * 0.16;
    }

    // Pose específica por expresión / acción
    let ikL = null, ikR = null;
    let armLDeg = 19, foreLDeg = 0, wrLDeg = -19, usePalmL = false;
    let armRDeg = -16, foreRDeg = 0, wrRDeg = 16, usePalmR = false;

    if (expr === 'timida') {
      const s = Math.sin(t * 3.0);
      headDeg = s * 3.0;
      rootDx = s * 5;
      rootDy += Math.abs(s) * 4;
      scarfDeg = -4 + s * 4;
      const hRad = headDeg * DEG;
      const rotPt = (px, py) => {
        const dx = px - 4012, dy = py - 1068;
        return [4012 + dx * Math.cos(hRad) - dy * Math.sin(hRad), 1068 + dx * Math.sin(hRad) + dy * Math.cos(hRad)];
      };
      const [wlx, wly] = rotPt(3876, 1086);
      const [wrx, wry] = rotPt(4066, 1086);
      ikL = solveArmIK(3956, 1152, wlx, wly, -1, 96, 122);
      ikR = solveArmIK(4088, 1154, wrx, wry, 1, 76, 132);
    } else if (expr === 'asustada') {
      const sh = Math.sin(t * 26.0) * 4.5;
      headDeg = Math.sin(t * 18.0) * 1.6;
      rootDx = sh;
      rootDy += 4;
      scarfDeg = sh * 0.8;
      const hRad = headDeg * DEG;
      const rotPt = (px, py) => {
        const dx = px - 4012, dy = py - 1068;
        return [4012 + dx * Math.cos(hRad) - dy * Math.sin(hRad), 1068 + dx * Math.sin(hRad) + dy * Math.cos(hRad)];
      };
      const [wlx, wly] = rotPt(3995, 1088);
      const [wrx, wry] = rotPt(4106, 1088);
      ikL = solveArmIK(3956, 1152, wlx, wly, -1, 78, 144);
      ikR = solveArmIK(4088, 1154, wrx, wry, 1, 82, 126);
    } else if (cheer > 0) {
      const b = Math.abs(Math.sin(t * 4.2)) * cheer;
      if (J === 0) rootDy -= b * 28;
      headDeg = (J > 0 ? (J - 0.5) * 6 : Math.sin(t * 4.2) * 4) * cheer;
      armLDeg = 19 + (96 + b * 16 + J * 10) * cheer;
      foreLDeg = (10 + b * 10) * cheer;
      wrLDeg = -19 * (1 - cheer);
      armRDeg = -16 - (99 + b * 16 + J * 10) * cheer;
      foreRDeg = (-10 - b * 10) * cheer;
      wrRDeg = 16 * (1 - cheer);
      scarfDeg = (-8 - b * 14 - J * 16) * cheer;
      usePalmL = cheer > 0.35;
      usePalmR = cheer > 0.35;
    } else if (wave > 0) {
      const w = Math.sin(t * 5.2);
      rootDy += br * 5 * wave;
      headDeg = br * 2.2 * wave;
      armLDeg = 19 + (88 + w * 5) * wave;
      foreLDeg = (22 + w * 14) * wave;
      wrLDeg = -19 * (1 - wave) + (4 + w * 8) * wave;
      armRDeg = -16 - (2 + br * 2) * wave;
      foreRDeg = -6 * wave;
      wrRDeg = 16;
      scarfDeg = (-6 + br * 6) * wave;
      usePalmL = wave > 0.35;
    } else if (expr === 'triste') {
      const brSlow = Math.sin(t * 1.5);
      rootDy += 8 + brSlow * 4;
      headDy = 12;
      headDeg = -3.5 + brSlow * 1.5;
      armLDeg = 12; foreLDeg = -4; wrLDeg = -8;
      armRDeg = -10; foreRDeg = 4; wrRDeg = 6;
      scarfDeg = brSlow * 2;
    } else {
      // Reposo suave con respiración sutil
      rootDy += br * 3;
      headDeg = br * 1.2;
      armLDeg = 19 + br * 1.2;
      armRDeg = -16 - br * 1.2;
      scarfDeg = br * 2.5;
    }

    // Sombra en el suelo
    if (pose.shadow !== false) {
      const liftRatio = clamp((airPx / size) + (J * 0.14), 0, 0.5);
      drawShadow(ctx, x, groundY, size * 0.135 * (1 - liftRatio), size * 0.021);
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

    // Pasar al espacio nativo de Amy (frente)
    ctx.translate(x, groundY - airPx);
    ctx.scale(K, K);
    ctx.translate(-OX + rootDx, -OY + rootDy);

    // 1. Piernas
    const drawFrontLeg = (hx, hy, hipDeg, shDeg, btDeg, bootName, lsy, ssy) => {
      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(hipDeg * DEG);
      ctx.scale(1, lsy);
      drawPiece(ctx, 'thigh');
      ctx.translate(0, 92);
      ctx.scale(1, 1 / lsy);
      ctx.rotate(shDeg * DEG);
      ctx.scale(1, ssy);
      drawPiece(ctx, 'shin');
      ctx.translate(0, bootName === 'bootL' ? 86 : 84);
      ctx.scale(1, 1 / ssy);
      ctx.rotate(btDeg * DEG);
      drawPiece(ctx, bootName);
      ctx.restore();
    };
    drawFrontLeg(3961, 1538, legLDeg, shinLDeg, bootLDeg, 'bootL', legLSy, shinLSy);
    drawFrontLeg(4053, 1536, legRDeg, shinRDeg, bootRDeg, 'bootR', legRSy, shinRSy);

    // Helpers de cabeza y brazos
    const drawHead = () => {
      drawAt(ctx, HEAD_BY_EXPR[expr], 4012, 1068 + headDy, headDeg, 1, 1);
    };
    const drawRegularArm = (shX, shY, shDeg, elDeg, wrDeg, handName) => {
      ctx.save();
      ctx.translate(shX, shY);
      ctx.rotate(shDeg * DEG);
      drawPiece(ctx, 'upperArm');
      ctx.translate(0, 96);
      ctx.rotate(elDeg * DEG);
      ctx.save();
      ctx.translate(0, 96);
      ctx.rotate(wrDeg * DEG);
      drawPiece(ctx, handName);
      ctx.restore();
      drawPiece(ctx, 'foreArm');
      ctx.restore();
    };
    const drawIKArm = (shX, shY, ik) => {
      ctx.save();
      ctx.translate(shX, shY);
      ctx.rotate(ik.sh * DEG);
      ctx.save();
      ctx.scale(1, ik.L1 / 96);
      drawPiece(ctx, 'upperArm');
      ctx.restore();
      ctx.translate(0, ik.L1);
      ctx.rotate(ik.el * DEG);
      ctx.scale(1, ik.L2 / 96);
      drawPiece(ctx, 'foreArm');
      ctx.restore();
    };

    if (handsOnFace) {
      // Tímida / Asustada: torso y bufanda detrás, cabeza con manitos encima, puños de manga envolviendo las muñecas
      drawAt(ctx, 'torsoFront', 4012, 1538, 0, 1, 1);
      drawAt(ctx, 'scarfFront', 4064, 1132, scarfDeg, 1, 1);
      drawHead();
      drawIKArm(3956, 1152, ikL);
      drawIKArm(4088, 1154, ikR);
    } else {
      // Normal / Feliz / Triste: cabeza detrás del cuello de bufanda, brazos delante del pelo para ver las palmas
      drawHead();
      drawRegularArm(3956, 1152, armLDeg, foreLDeg, wrLDeg, usePalmL ? 'palmL' : 'handL');
      drawRegularArm(4088, 1154, armRDeg, foreRDeg, wrRDeg, usePalmR ? 'palmR' : 'handR');
      drawAt(ctx, 'torsoFront', 4012, 1538, 0, 1, 1);
      drawAt(ctx, 'scarfFront', 4064, 1132, scarfDeg, 1, 1);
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

    // Origen nativo del rig de perfil: centro X = 2900, suelo Y = 1902
    const OX = 2900;
    const OY = 1902;

    const move = run * (1 - J) * (1 - C);
    const ampLeg = 22 + 16 * run;
    const ampArm = 20 + 22 * run;
    const bob = Math.abs(Math.cos(ph)) * (12 + 18 * run) * move + br * 3 * (1 - run) * (1 - J) - J * 42 + C * 76;
    const lean = (-2.5 - 4.5 * run) * move - J * 4 - C * 8;
    const headDeg = -lean * 0.5 + Math.sin(ph * 2 - 0.5) * (1.5 + 2.0 * run) * move + br * 1.4 * (1 - run);
    const scarfDeg = (-14 - 28 * run) * move + Math.sin(ph * 2 - 0.8) * (6 + 8 * run) * move - J * 32 + br * 3 * (1 - run);

    // Sombra en el suelo
    if (pose.shadow !== false) {
      const shScale = clamp(1 - (airPx / size) - Math.max(0, bob) / 260, 0.45, 1.05);
      drawShadow(ctx, x, groundY, size * 0.145 * shScale, size * 0.022);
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
      ctx.translate(2900, 1500);
      ctx.rotate(lean * DEG);
      ctx.translate(-2900, -1500);
    }

    const drawSideLeg = (hipX, phaseShift, dark, idx) => {
      let hip, knee, foot;
      if (run < 0.02 && J === 0 && C === 0) {
        hip = dark ? 3 : 0;
        knee = dark ? -3 : 0;
        foot = 0;
      } else {
        const s = Math.sin(ph + phaseShift);
        const c = Math.cos(ph + phaseShift);
        const hipRun = s * ampLeg;
        const kneeRun = -Math.max(0, (14 + 22 * run) - c * (14 + 18 * run));
        const footRun = clamp(-hipRun * 0.35 - kneeRun * 0.45, -18, 20);
        const hipJ = (idx === 0 ? 34 : -24);
        const kneeJ = (idx === 0 ? -48 : -36);
        const hipC = 42;
        const kneeC = -78;
        hip = hipRun * move + hipJ * J + hipC * C;
        knee = kneeRun * move + kneeJ * J + kneeC * C;
        foot = footRun * move + (idx === 0 ? 12 : -10) * J + 36 * C;
      }
      ctx.save();
      ctx.translate(hipX, 1538);
      ctx.rotate(hip * DEG);
      drawPiece(ctx, 'thigh', dark);
      ctx.translate(0, 88);
      ctx.rotate(knee * DEG);
      drawPiece(ctx, 'shin', dark);
      ctx.translate(0, dark ? 82 : 84);
      ctx.rotate(foot * DEG);
      drawPiece(ctx, 'bootSide', dark);
      ctx.restore();
    };

    const drawSideArm = (shX, phaseShift, dark, idx) => {
      let sh, elb;
      if (run < 0.02 && up === 0 && C === 0) {
        sh = dark ? 8 : -8;
        elb = dark ? -4 : 4;
      } else {
        const s = Math.sin(ph + phaseShift);
        const shRun = s * ampArm;
        const elbRun = (14 + 34 * run) + (run > 0.5 ? s * 22 : Math.max(0, s) * 14);
        const shUp = 110 + (idx === 0 ? 12 : -12);
        const elbUp = 22;
        sh = shRun * move * (1 - up) + shUp * up + 16 * C * (1 - up);
        elb = elbRun * move * (1 - up) + elbUp * up + 34 * C * (1 - up);
      }
      ctx.save();
      ctx.translate(shX, 1172);
      ctx.rotate(sh * DEG);
      drawPiece(ctx, 'upperArm', dark);
      ctx.translate(0, 92);
      ctx.rotate(elb * DEG);
      ctx.save();
      ctx.translate(0, 92);
      drawPiece(ctx, 'handSide', dark);
      ctx.restore();
      drawPiece(ctx, 'foreArm', dark);
      ctx.restore();
    };

    // Orden de capas de perfil (fondo -> frente)
    drawSideLeg(run < 0.02 ? 2882 : 2894, Math.PI, true, 1);
    drawSideArm(run < 0.02 ? 2878 : 2888, 0, true, 1);
    drawSideLeg(run < 0.02 ? 2918 : 2906, 0, false, 0);
    drawAt(ctx, 'headSide', 2878, 1078, headDeg, 1, 1);
    drawAt(ctx, 'torsoSide', 2900, 1538, 0, 1, 1);
    drawAt(ctx, 'scarfSide', 2846, 1144, scarfDeg, 1, 1);
    drawSideArm(2908, Math.PI, false, 0);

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

    // Origen nativo del rig de espalda: centro X = 5144, suelo Y = 1870
    const OX = 5144;
    const OY = 1870;

    const move = run * (1 - J) * (1 - C);
    const bob = Math.abs(Math.cos(ph)) * 22 * move + br * 2 * (1 - run) * (1 - J) - J * 52 + C * 72;
    const sway = Math.sin(ph) * 14 * move;
    const liftL = Math.pow(Math.max(0, Math.sin(ph)), 0.8) * move;
    const liftR = Math.pow(Math.max(0, -Math.sin(ph)), 0.8) * move;
    const headDeg = Math.sin(ph) * 2.5 * move;

    if (pose.shadow !== false) {
      const shScale = clamp(1 - (airPx / size) - Math.max(0, bob) / 160, 0.45, 1.05);
      drawShadow(ctx, x + sway * 0.5 * K, groundY, size * 0.135 * shScale, size * 0.02);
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

    // Piernas de espalda (fieles al movimiento aprobado en visor-amy.html)
    const drawBackLeg = (hx, hy, sideSign, lift, bootName) => {
      const hipDeg = sideSign * (-lift * 8 + 2) + sideSign * (J * -16 + C * 24);
      const lsy = 1 - 0.22 * lift - 0.22 * J - 0.30 * C;
      const ssy = 1 - 0.45 * lift - 0.35 * J - 0.22 * C;
      const bsy = 1 + 0.40 * lift;
      const bDeg = sideSign * (lift * 6 - 2);
      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(hipDeg * DEG);
      ctx.scale(1, lsy);
      drawPiece(ctx, 'thigh');
      ctx.translate(0, 88);
      ctx.scale(1, ssy);
      drawPiece(ctx, 'shin');
      ctx.translate(0, 78);
      ctx.rotate(bDeg * DEG);
      ctx.scale(1, bsy);
      drawPiece(ctx, bootName);
      ctx.restore();
    };
    drawBackLeg(5094, 1538, -1, liftL, 'bootBackL');
    drawBackLeg(5192, 1538, 1, liftR, 'bootBackR');

    // Brazos de espalda (balanceo limpio sin achicar manga, igual al aprobado)
    const drawBackArm = (shX, shY, sideSign, oppLift, handName) => {
      const baseSh = sideSign * -16;
      const runSh = sideSign * -(20 + oppLift * 18);
      const runEl = sideSign * -(oppLift * 26);
      const shDeg = (baseSh * (1 - move) + runSh * move) * (1 - up) + sideSign * -128 * up;
      const elDeg = runEl * (1 - up) + sideSign * -22 * up;
      const wrDeg = sideSign * 14 * (1 - up);
      ctx.save();
      ctx.translate(shX, shY);
      ctx.rotate(shDeg * DEG);
      drawPiece(ctx, 'upperArm');
      ctx.translate(0, 92);
      ctx.rotate(elDeg * DEG);
      ctx.save();
      ctx.translate(0, 94);
      ctx.rotate(wrDeg * DEG);
      drawPiece(ctx, handName);
      ctx.restore();
      drawPiece(ctx, 'foreArm');
      ctx.restore();
    };
    drawBackArm(5072, 1170, -1, liftR, 'handL');
    drawBackArm(5214, 1170, 1, liftL, 'handR');

    // Torso y cabeza de espalda
    drawAt(ctx, 'torsoBack', 5144, 1538, 0, 1, 1);
    drawAt(ctx, 'headBack', 5144, 1106, headDeg, 1, 1);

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

  root.Amy = {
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
