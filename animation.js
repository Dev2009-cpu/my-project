(() => {
  const canvas = document.getElementById("scene");
  const ctx = canvas.getContext("2d");

  const playPauseBtn = document.getElementById("playPauseBtn");
  const playIcon = document.getElementById("playIcon");
  const pauseIcon = document.getElementById("pauseIcon");
  const replayBtn = document.getElementById("replayBtn");
  const timeline = document.getElementById("timeline");
  const timeLabel = document.getElementById("timeLabel");
  const recordBtn = document.getElementById("recordBtn");
  const recordLabel = document.getElementById("recordLabel");

  // Logical coordinate space (16:9 HD)
  const W = 1280;
  const H = 720;
  const DURATION = 10.0; // seconds

  // State
  let elapsed = 0;
  let playing = true;
  let lastTs = null;
  let scrubbing = false;
  let recording = false;

  // Deterministic seeded RNG so every replay / export is identical
  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const rand = mulberry32(2026);

  // Stars
  const stars = Array.from({ length: 65 }, () => ({
    x: rand() * W,
    y: rand() * (H * 0.56),
    r: 0.9 + rand() * 2.1,
    phase: rand() * Math.PI * 2,
    speed: 1.5 + rand() * 2.4,
  }));

  // Floating sunlit dust motes
  const motes = Array.from({ length: 34 }, () => ({
    x: rand() * W,
    y: 120 + rand() * (H * 0.72),
    r: 1.5 + rand() * 3.8,
    driftX: 8 + rand() * 22,
    driftY: 6 + rand() * 14,
    phase: rand() * Math.PI * 2,
    alpha: 0.2 + rand() * 0.45,
  }));

  // Clouds
  const clouds = [
    { x: 140, y: 155, s: 1.05, v: 18, layer: 0 },
    { x: 960, y: 130, s: 0.85, v: 14, layer: 0 },
    { x: 520, y: 235, s: 0.7, v: 11, layer: 1 },
    { x: 1130, y: 255, s: 0.92, v: 16, layer: 1 },
    { x: -40, y: 280, s: 0.62, v: 10, layer: 1 },
  ];

  // Birds
  const birds = [
    { start: 3.1, y0: 255, yAmp: 22, speed: 125, scale: 1.0, phase: 0.0 },
    { start: 3.55, y0: 225, yAmp: 18, speed: 138, scale: 0.82, phase: 1.3 },
    { start: 3.9, y0: 278, yAmp: 15, speed: 118, scale: 0.7, phase: 2.5 },
    { start: 5.2, y0: 195, yAmp: 20, speed: 145, scale: 0.65, phase: 0.7 },
    { start: 5.45, y0: 218, yAmp: 16, speed: 132, scale: 0.58, phase: 1.9 },
  ];

  // Flowers in the foreground meadow
  const flowers = Array.from({ length: 28 }, (_, i) => {
    const x = 35 + i * 46 + (rand() - 0.5) * 26;
    const hillY = 588 + Math.sin(x * 0.0052 + 0.6) * 28 + Math.cos(x * 0.011) * 8;
    const colors = ["#ff8fab", "#ffd166", "#fff5e1", "#ff9f68", "#cdb4db"];
    return {
      x,
      y: hillY + 14 + rand() * 88,
      h: 16 + rand() * 18,
      phase: rand() * Math.PI * 2,
      color: colors[Math.floor(rand() * colors.length)],
      petals: 5,
      r: 4 + rand() * 2.5,
    };
  });

  // Confetti / sparkles around "Bonjour !"
  const sparkles = Array.from({ length: 18 }, (_, i) => {
    const angle = (i / 18) * Math.PI * 2 + (rand() - 0.5) * 0.25;
    const dist = 135 + rand() * 125;
    return {
      ox: Math.cos(angle) * dist * 1.45,
      oy: Math.sin(angle) * dist * 0.68,
      size: 6 + rand() * 9,
      delay: 4.35 + rand() * 0.9,
      rot: rand() * Math.PI,
      color: i % 3 === 0 ? "#fff6d1" : i % 3 === 1 ? "#ffd166" : "#ff9b71",
    };
  });

  // Math / easing helpers
  const clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const invLerp = (a, b, v) => clamp((v - a) / (b - a));
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeInOutCubic = (t) =>
    t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const easeOutBack = (t) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };

  function lerpColor(c1, c2, t) {
    const r = Math.round(lerp(c1[0], c2[0], t));
    const g = Math.round(lerp(c1[1], c2[1], t));
    const b = Math.round(lerp(c1[2], c2[2], t));
    return `rgb(${r}, ${g}, ${b})`;
  }

  function multiColor(stops, t) {
    const clamped = clamp(t);
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i];
      const b = stops[i + 1];
      if (clamped >= a.at && clamped <= b.at) {
        return lerpColor(a.c, b.c, (clamped - a.at) / (b.at - a.at));
      }
    }
    return lerpColor(stops[stops.length - 1].c, stops[stops.length - 1].c, 0);
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.min(DURATION, sec));
    const whole = Math.floor(s);
    const m = Math.floor(whole / 60);
    const r = whole % 60;
    return `${m}:${r.toString().padStart(2, "0")}`;
  }

  // Drawing layers
  function drawSky(dawn) {
    const top = multiColor(
      [
        { at: 0.0, c: [17, 22, 56] },
        { at: 0.42, c: [73, 62, 128] },
        { at: 0.78, c: [122, 179, 232] },
        { at: 1.0, c: [98, 178, 240] },
      ],
      dawn
    );
    const mid = multiColor(
      [
        { at: 0.0, c: [42, 41, 90] },
        { at: 0.4, c: [198, 108, 134] },
        { at: 0.78, c: [255, 200, 152] },
        { at: 1.0, c: [196, 228, 250] },
      ],
      dawn
    );
    const bot = multiColor(
      [
        { at: 0.0, c: [82, 58, 104] },
        { at: 0.36, c: [255, 162, 115] },
        { at: 0.75, c: [255, 232, 184] },
        { at: 1.0, c: [255, 244, 214] },
      ],
      dawn
    );

    const grad = ctx.createLinearGradient(0, 0, 0, H * 0.8);
    grad.addColorStop(0, top);
    grad.addColorStop(0.56, mid);
    grad.addColorStop(1, bot);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  function drawStars(t, dawn) {
    const vis = clamp(1 - dawn * 1.85);
    if (vis <= 0.01) return;
    ctx.save();
    for (const s of stars) {
      const twinkle = 0.55 + 0.45 * Math.sin(t * s.speed + s.phase);
      ctx.globalAlpha = vis * twinkle;
      ctx.fillStyle = "#fff8e8";
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawSun(t, sunP) {
    const x = W * 0.5;
    const y = lerp(555, 215, sunP);
    const r = lerp(58, 86, sunP);

    // Soft atmospheric halos
    const glow = ctx.createRadialGradient(x, y, r * 0.4, x, y, r * 4.4);
    glow.addColorStop(0, `rgba(255, 242, 185, ${lerp(0.45, 0.72, sunP)})`);
    glow.addColorStop(0.32, `rgba(255, 190, 120, ${lerp(0.28, 0.34, sunP)})`);
    glow.addColorStop(0.68, `rgba(255, 145, 105, ${lerp(0.1, 0.1, sunP)})`);
    glow.addColorStop(1, "rgba(255, 145, 105, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, r * 4.4, 0, Math.PI * 2);
    ctx.fill();

    // Rotating subtle geometric sun rays
    const rayAlpha = invLerp(0.12, 0.85, sunP) * 0.24;
    if (rayAlpha > 0.01) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(t * 0.18);
      const count = 12;
      for (let i = 0; i < count; i++) {
        ctx.save();
        ctx.rotate((i / count) * Math.PI * 2);
        const rayGrad = ctx.createLinearGradient(0, r + 10, 0, r + 150);
        rayGrad.addColorStop(0, `rgba(255, 244, 198, ${rayAlpha})`);
        rayGrad.addColorStop(1, "rgba(255, 244, 198, 0)");
        ctx.fillStyle = rayGrad;
        ctx.beginPath();
        ctx.moveTo(-12, r + 10);
        ctx.lineTo(12, r + 10);
        ctx.lineTo(28, r + 150);
        ctx.lineTo(-28, r + 150);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    // Sun disc
    const disc = ctx.createLinearGradient(x, y - r, x, y + r);
    disc.addColorStop(0, "#fff8d4");
    disc.addColorStop(0.55, "#ffd46b");
    disc.addColorStop(1, "#ff995e");
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    // Friendly minimalist face appearing once the sun wakes up
    const faceA = invLerp(0.42, 0.9, sunP);
    if (faceA > 0.01) {
      ctx.save();
      ctx.translate(x, y + 4);
      ctx.globalAlpha = faceA;

      // Cheeks
      ctx.fillStyle = "rgba(255, 118, 92, 0.45)";
      ctx.beginPath();
      ctx.ellipse(-r * 0.42, r * 0.14, r * 0.14, r * 0.08, 0, 0, Math.PI * 2);
      ctx.ellipse(r * 0.42, r * 0.14, r * 0.14, r * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();

      // Blink once near t=6.8s
      const blink =
        t > 6.72 && t < 6.9
          ? 1 - Math.sin(((t - 6.72) / 0.18) * Math.PI)
          : 1;

      ctx.strokeStyle = "#7a3b1e";
      ctx.fillStyle = "#7a3b1e";
      ctx.lineCap = "round";
      ctx.lineWidth = 4.2;

      // Eyes
      for (const sx of [-1, 1]) {
        const ex = sx * r * 0.25;
        const ey = -r * 0.08;
        if (blink < 0.35) {
          ctx.beginPath();
          ctx.moveTo(ex - 7, ey);
          ctx.lineTo(ex + 7, ey);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.ellipse(ex, ey, 6.2, 7.6 * blink, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
          ctx.beginPath();
          ctx.arc(ex - 2, ey - 2.4 * blink, 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#7a3b1e";
        }
      }

      // Warm smile
      ctx.beginPath();
      ctx.arc(0, r * 0.04, r * 0.22, 0.18 * Math.PI, 0.82 * Math.PI);
      ctx.stroke();

      ctx.restore();
    }
  }

  function drawCloud(cx, cy, s, alpha, tint) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = tint;
    ctx.beginPath();
    ctx.arc(-48, 8, 28, Math.PI * 0.5, Math.PI * 1.5);
    ctx.arc(-20, -14, 34, Math.PI * 0.9, Math.PI * 1.88);
    ctx.arc(20, -18, 40, Math.PI * 1.05, Math.PI * 1.92);
    ctx.arc(54, 4, 28, Math.PI * 1.3, Math.PI * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawClouds(t, dawn) {
    const tint = multiColor(
      [
        { at: 0.0, c: [110, 98, 150] },
        { at: 0.42, c: [255, 200, 185] },
        { at: 1.0, c: [255, 252, 246] },
      ],
      dawn
    );
    const alpha = lerp(0.32, 0.86, dawn);
    for (const c of clouds) {
      const x = ((c.x + t * c.v + 180) % (W + 360)) - 180;
      const bob = Math.sin(t * 0.5 + c.y) * 4;
      drawCloud(x, c.y + bob, c.s, alpha * (c.layer === 0 ? 0.95 : 0.72), tint);
    }
  }

  function drawBirds(t) {
    ctx.save();
    ctx.strokeStyle = "rgba(74, 52, 68, 0.78)";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    for (const b of birds) {
      const local = t - b.start;
      if (local < 0) continue;
      const x = -60 + local * b.speed;
      if (x > W + 60) continue;
      const y = b.y0 + Math.sin(local * 1.5 + b.phase) * b.yAmp;
      const flap = Math.sin(local * 9.5 + b.phase) * 9 * b.scale;
      const span = 18 * b.scale;
      ctx.beginPath();
      ctx.moveTo(x - span, y - flap);
      ctx.quadraticCurveTo(x - span * 0.45, y - 9 * b.scale, x, y);
      ctx.quadraticCurveTo(x + span * 0.45, y - 9 * b.scale, x + span, y - flap);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawHouse(x, y, scale, dawn) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);

    // Chimney
    ctx.fillStyle = multiColor(
      [
        { at: 0, c: [38, 34, 62] },
        { at: 1, c: [110, 74, 80] },
      ],
      dawn
    );
    ctx.fillRect(14, -46, 11, 24);

    // Gentle curling smoke puffs
    const smokeVis = lerp(0.5, 0.25, dawn);
    for (let i = 0; i < 4; i++) {
      const p = ((elapsed * 0.45 + i * 0.25) % 1);
      const sx = 19 + Math.sin(p * 5 + i) * 7 + p * 12;
      const sy = -50 - p * 44;
      ctx.fillStyle = `rgba(255, 244, 232, ${(1 - p) * smokeVis})`;
      ctx.beginPath();
      ctx.arc(sx, sy, 4 + p * 8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Wall
    ctx.fillStyle = multiColor(
      [
        { at: 0, c: [58, 52, 86] },
        { at: 1, c: [252, 234, 212] },
      ],
      dawn
    );
    ctx.fillRect(-30, -18, 60, 42);

    // Roof
    ctx.fillStyle = multiColor(
      [
        { at: 0, c: [35, 30, 56] },
        { at: 1, c: [198, 92, 74] },
      ],
      dawn
    );
    ctx.beginPath();
    ctx.moveTo(-38, -16);
    ctx.lineTo(0, -44);
    ctx.lineTo(38, -16);
    ctx.closePath();
    ctx.fill();

    // Door
    ctx.fillStyle = multiColor(
      [
        { at: 0, c: [28, 25, 45] },
        { at: 1, c: [148, 86, 62] },
      ],
      dawn
    );
    ctx.fillRect(-7, 2, 14, 22);

    // Warm lit windows that soften as morning arrives
    const winColor = multiColor(
      [
        { at: 0, c: [255, 218, 128] },
        { at: 0.75, c: [255, 232, 168] },
        { at: 1, c: [158, 206, 230] },
      ],
      dawn
    );
    ctx.fillStyle = winColor;
    ctx.fillRect(-23, -8, 11, 11);
    ctx.fillRect(12, -8, 11, 11);

    ctx.restore();
  }

  function drawTree(x, y, s, color, t, phase) {
    const sway = Math.sin(t * 1.4 + phase) * 2.5;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    // Trunk
    ctx.fillStyle = "#4c3832";
    ctx.fillRect(-3.5, -24, 7, 28);
    // Crown
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(sway * 0.6, -34, 19, 0, Math.PI * 2);
    ctx.arc(-12 + sway * 0.4, -27, 13, 0, Math.PI * 2);
    ctx.arc(12 + sway * 0.5, -27, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawHills(t, dawn) {
    // Far mountains / hill
    const farColor = multiColor(
      [
        { at: 0, c: [46, 44, 86] },
        { at: 0.45, c: [132, 108, 146] },
        { at: 1, c: [130, 184, 164] },
      ],
      dawn
    );
    ctx.fillStyle = farColor;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 16) {
      const y = 478 + Math.sin(x * 0.0042 + 1.2) * 44 + Math.cos(x * 0.009) * 14;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();

    // Mid rolling hill
    const midColor = multiColor(
      [
        { at: 0, c: [34, 46, 68] },
        { at: 0.45, c: [76, 108, 102] },
        { at: 1, c: [106, 174, 122] },
      ],
      dawn
    );
    ctx.fillStyle = midColor;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 16) {
      const y = 528 + Math.sin(x * 0.0048 - 0.7) * 32 + Math.sin(x * 0.01) * 8;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();

    // Cozy village house & trees resting on the mid hill
    const treeFar = multiColor(
      [
        { at: 0, c: [26, 38, 56] },
        { at: 1, c: [64, 134, 92] },
      ],
      dawn
    );
    drawTree(220, 520, 1.05, treeFar, t, 0.2);
    drawTree(262, 526, 0.8, treeFar, t, 1.4);
    drawHouse(1005, 514, 1.08, dawn);
    drawTree(1068, 528, 0.96, treeFar, t, 2.2);
    drawTree(1106, 535, 0.75, treeFar, t, 0.9);

    // Foreground meadow hill
    const nearColor = multiColor(
      [
        { at: 0, c: [24, 34, 50] },
        { at: 0.45, c: [52, 88, 78] },
        { at: 1, c: [82, 152, 92] },
      ],
      dawn
    );
    ctx.fillStyle = nearColor;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 16) {
      const y = 588 + Math.sin(x * 0.0052 + 0.6) * 28 + Math.cos(x * 0.011) * 8;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();

    // Soft swaying flowers blooming as the sun rises
    const bloom = easeOutBack(invLerp(2.4, 5.2, t));
    if (bloom > 0.01) {
      for (const f of flowers) {
        const sway = Math.sin(t * 2.1 + f.phase) * 4;
        const h = f.h * clamp(bloom, 0, 1.15);
        ctx.strokeStyle = lerpColor([40, 74, 62], [58, 128, 68], dawn);
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(f.x, f.y);
        ctx.quadraticCurveTo(f.x + sway * 0.5, f.y - h * 0.5, f.x + sway, f.y - h);
        ctx.stroke();

        const pr = f.r * clamp(bloom, 0, 1.2);
        const fx = f.x + sway;
        const fy = f.y - h;
        ctx.fillStyle = f.color;
        for (let p = 0; p < f.petals; p++) {
          const a = (p / f.petals) * Math.PI * 2 + f.phase;
          ctx.beginPath();
          ctx.arc(fx + Math.cos(a) * pr * 0.85, fy + Math.sin(a) * pr * 0.85, pr * 0.55, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = "#ffe066";
        ctx.beginPath();
        ctx.arc(fx, fy, pr * 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawMotes(t, dawn) {
    const vis = invLerp(0.25, 0.9, dawn);
    if (vis <= 0.01) return;
    ctx.save();
    for (const m of motes) {
      const x = (m.x + t * m.driftX) % W;
      const y = m.y + Math.sin(t * 0.9 + m.phase) * m.driftY;
      ctx.globalAlpha = vis * m.alpha * (0.65 + 0.35 * Math.sin(t * 2 + m.phase));
      ctx.fillStyle = "#fff7d6";
      ctx.beginPath();
      ctx.arc(x, y, m.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawSparkle(x, y, size, rot, color, alpha) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const a2 = a + Math.PI / 4;
      if (i === 0) ctx.moveTo(Math.cos(a) * size, Math.sin(a) * size);
      else ctx.lineTo(Math.cos(a) * size, Math.sin(a) * size);
      ctx.lineTo(Math.cos(a2) * size * 0.28, Math.sin(a2) * size * 0.28);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawGreeting(t) {
    const word = "Bonjour !";
    const baseY = 398;
    const startT = 3.55;
    const stagger = 0.095;

    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = '400 118px "Pacifico", "Fredoka", Georgia, serif';

    // Measure letter positions centered
    const widths = Array.from(word, (ch) => ctx.measureText(ch).width);
    const totalW = widths.reduce((a, b) => a + b, 0);
    let cursorX = W * 0.5 - totalW / 2;

    // Gentle floating breath after reveal
    const floatAll = Math.sin(t * 2.1) * 4.5 * invLerp(4.8, 6.0, t);

    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      const cw = widths[i];
      const cx = cursorX + cw / 2;
      cursorX += cw;

      const p = invLerp(startT + i * stagger, startT + i * stagger + 0.62, t);
      if (p <= 0) continue;

      const pop = easeOutBack(p);
      const lift = (1 - easeOutCubic(p)) * 46;
      const alpha = clamp(p * 1.8);
      const bob = Math.sin(t * 2.6 + i * 0.45) * 2.5 * invLerp(4.9, 6.2, t);

      ctx.save();
      ctx.translate(cx, baseY + lift + floatAll + bob);
      ctx.scale(lerp(0.55, 1, pop), lerp(0.55, 1, pop));
      ctx.rotate(lerp(-0.14, 0, easeOutCubic(p)));
      ctx.globalAlpha = alpha;

      // Soft warm shadow
      ctx.shadowColor = "rgba(88, 42, 34, 0.34)";
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 8;

      // Thick white outline for crisp contrast over clouds & sun
      ctx.lineWidth = 10;
      ctx.lineJoin = "round";
      ctx.strokeStyle = "rgba(255, 252, 245, 0.94)";
      ctx.strokeText(ch, 0, 0);

      // Warm sunrise gradient fill
      ctx.shadowColor = "transparent";
      const grad = ctx.createLinearGradient(0, -56, 0, 44);
      grad.addColorStop(0, "#fffdf5");
      grad.addColorStop(0.5, "#ffe49e");
      grad.addColorStop(1, "#ff9768");
      ctx.fillStyle = grad;
      ctx.fillText(ch, 0, 0);

      ctx.restore();
    }

    // Flourish underline stroke
    const lineP = easeInOutCubic(invLerp(4.6, 5.5, t));
    if (lineP > 0.01) {
      const lx0 = W * 0.5 - 190;
      const lx1 = W * 0.5 + 190;
      const ly = baseY + 74 + floatAll;
      ctx.save();
      ctx.strokeStyle = "rgba(255, 248, 224, 0.92)";
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.shadowColor = "rgba(88, 42, 34, 0.25)";
      ctx.shadowBlur = 10;
      ctx.beginPath();
      const steps = 40;
      const limit = Math.floor(steps * lineP);
      for (let i = 0; i <= limit; i++) {
        const u = i / steps;
        const px = lerp(lx0, lx1, u);
        const py = ly + Math.sin(u * Math.PI) * 10;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Sparkles popping around the text
    for (const sp of sparkles) {
      const local = t - sp.delay;
      if (local < 0 || local > 2.2) continue;
      const life = local / 2.2;
      const pop = Math.sin(life * Math.PI);
      const sx = W * 0.5 + sp.ox * lerp(0.8, 1.08, easeOutCubic(life));
      const sy = baseY + sp.oy * lerp(0.8, 1.08, easeOutCubic(life)) + floatAll;
      drawSparkle(sx, sy, sp.size * (0.4 + 0.8 * pop), sp.rot + local * 0.8, sp.color, pop * 0.9);
    }

    // Warm French subtitle
    const subP = easeOutCubic(invLerp(5.35, 6.25, t));
    if (subP > 0.01) {
      ctx.save();
      ctx.globalAlpha = subP;
      ctx.font = '600 28px "Plus Jakarta Sans", -apple-system, sans-serif';
      ctx.fillStyle = "#fffaf0";
      ctx.shadowColor = "rgba(52, 34, 48, 0.45)";
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 3;
      ctx.fillText(
        "Belle journée à toi ☀",
        W * 0.5,
        baseY + 124 + (1 - subP) * 18 + floatAll * 0.6
      );
      ctx.restore();
    }

    ctx.restore();
  }

  function drawVignette() {
    const v = ctx.createRadialGradient(W * 0.5, H * 0.5, W * 0.34, W * 0.5, H * 0.5, W * 0.72);
    v.addColorStop(0, "rgba(0,0,0,0)");
    v.addColorStop(1, "rgba(22, 14, 34, 0.24)");
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  }

  function render(t) {
    // Master choreography curves
    const dawn = easeInOutCubic(invLerp(0.0, 5.2, t));
    const sunP = easeOutCubic(invLerp(0.55, 4.4, t));

    ctx.clearRect(0, 0, W, H);
    drawSky(dawn);
    drawStars(t, dawn);
    drawSun(t, sunP);
    drawClouds(t, dawn);
    drawBirds(t);
    drawHills(t, dawn);
    drawMotes(t, dawn);
    drawGreeting(t);
    drawVignette();

    // Update UI progress bar
    if (!scrubbing) {
      timeline.value = String(Math.round((t / DURATION) * 1000));
    }
    timeLabel.textContent = `${formatTime(t)} / ${formatTime(DURATION)}`;
  }

  function syncPlayButton() {
    playIcon.hidden = playing;
    pauseIcon.hidden = !playing;
    playPauseBtn.setAttribute("aria-label", playing ? "Pause" : "Lecture");
  }

  function tick(ts) {
    if (lastTs === null) lastTs = ts;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;

    if (playing && !scrubbing) {
      elapsed += dt;
      if (elapsed >= DURATION) {
        if (recording) {
          elapsed = DURATION;
          render(elapsed);
          finishRecording();
          requestAnimationFrame(tick);
          return;
        }
        elapsed = 0; // seamless loop
      }
    }

    render(elapsed);
    requestAnimationFrame(tick);
  }

  // Controls
  playPauseBtn.addEventListener("click", () => {
    playing = !playing;
    syncPlayButton();
  });

  replayBtn.addEventListener("click", () => {
    elapsed = 0;
    playing = true;
    syncPlayButton();
    render(elapsed);
  });

  timeline.addEventListener("input", () => {
    scrubbing = true;
    elapsed = (Number(timeline.value) / 1000) * DURATION;
    render(elapsed);
  });

  timeline.addEventListener("change", () => {
    scrubbing = false;
  });

  // WebM video export right from the browser canvas
  let mediaRecorder = null;
  let recordedChunks = [];

  function finishRecording() {
    if (mediaRecorder && mediaRecorder.state === "recording") {
      mediaRecorder.stop();
    }
  }

  recordBtn.addEventListener("click", () => {
    if (recording) return;
    if (typeof canvas.captureStream !== "function" || typeof MediaRecorder === "undefined") {
      alert("L'export vidéo n'est pas pris en charge par ce navigateur.");
      return;
    }

    const mimeTypes = [
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ];
    const mimeType = mimeTypes.find((m) => MediaRecorder.isTypeSupported(m)) || "";

    try {
      const stream = canvas.captureStream(60);
      mediaRecorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType, videoBitsPerSecond: 6_000_000 } : undefined
      );
    } catch {
      alert("Impossible de démarrer l'enregistrement vidéo sur ce navigateur.");
      return;
    }

    recordedChunks = [];
    recording = true;
    recordBtn.disabled = true;
    recordBtn.classList.add("recording");
    recordLabel.textContent = "Enregistrement…";

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: "video/webm" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "bonjour-animation-2d.webm";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);

      recording = false;
      recordBtn.disabled = false;
      recordBtn.classList.remove("recording");
      recordLabel.textContent = "Exporter .webm";
      elapsed = 0;
    };

    // Start fresh from 0s and record one full 10s pass
    elapsed = 0;
    playing = true;
    syncPlayButton();
    mediaRecorder.start();
  });

  // Start immediately (and re-render smoothly once custom fonts finish loading)
  syncPlayButton();
  render(0);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => render(elapsed));
  }
  requestAnimationFrame(tick);
})();
