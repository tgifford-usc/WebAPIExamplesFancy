/* ============================================================================
 *  demo-shooter.js  —  "Spatial Invaders"
 * ----------------------------------------------------------------------------
 *  Same maths as the Magic Window, but now the floating objects are worth
 *  points. Targets are scattered around you in a full sphere; you aim by
 *  physically turning your body, and tap to fire along whatever direction the
 *  back of the phone is pointing.
 *
 *  This is the answer to "why would I want this?" in about ten seconds of
 *  play. The room becomes the level. Nothing else on the web can do that with
 *  fifty lines of trigonometry.
 * ==========================================================================*/

var Shooter = (function () {
  'use strict';

  var video, canvas, hudScore, hudTime, overlay, overTitle, overBody, overBtn;
  var tracker, cam, raf = null, started = false;
  var ROUND = 60;                       // seconds
  var state = 'idle';                   // idle | playing | over
  var targets = [], bursts = [];
  var score = 0, shots = 0, hits = 0, combo = 0, best = 0, endsAt = 0, lastT = 0;
  var actx = null;

  /* ------------------------------------------------------------------
   *  A bit of sound, because feedback is half of what makes a game feel
   *  good -- and because it is one more Web API for free.
   * ----------------------------------------------------------------*/
  function tone(f0, f1, dur, type, vol) {
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      var t = actx.currentTime;
      var o = actx.createOscillator(), g = actx.createGain();
      o.type = type || 'square';
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(vol || 0.12, t);
      g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      o.connect(g); g.connect(actx.destination);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* sound is a nicety, never a blocker */ }
  }

  /* ------------------------------------------------------------------
   *  Targets live at a compass bearing, an elevation and a distance --
   *  exactly the same three numbers a real landmark would have.
   * ----------------------------------------------------------------*/
  function spawn(awayFrom) {
    var az, tries = 0;
    do {
      az = Math.random() * 360;
      tries++;
    } while (tries < 12 && awayFrom != null &&
             Math.abs(((az - awayFrom + 540) % 360) - 180) < 45);

    return {
      az: az,
      el: -12 + Math.random() * 45,
      dist: 6 + Math.random() * 5,
      size: 0.55 + Math.random() * 0.3,
      vaz: (Math.random() - 0.5) * 14,      // degrees per second
      vel: (Math.random() - 0.5) * 7,
      hue: 10 + Math.random() * 40,
      phase: Math.random() * 6.28
    };
  }

  function targetDir(t) { return AR.dirFromAzEl(t.az, t.el); }

  /* ------------------------------------------------------------------
   *  Lifecycle
   * ----------------------------------------------------------------*/
  function enter() {
    video = document.getElementById('sgVideo');
    canvas = document.getElementById('sgCanvas');
    hudScore = document.getElementById('sgScore');
    hudTime = document.getElementById('sgTime');
    overlay = document.getElementById('sgOverlay');
    overTitle = document.getElementById('sgOverTitle');
    overBody = document.getElementById('sgOverBody');
    overBtn = document.getElementById('sgOverBtn');

    if (!started) {
      started = true;
      cam = new AR.Camera();
      tracker = new AR.Tracker({ smoothing: 0.4 });
      canvas.addEventListener('pointerdown', fire);
      overBtn.addEventListener('click', begin);
    }

    tracker.start(canvas);
    AR.startCamera(video).catch(function () { /* play against a black sky */ });
    showOverlay('Spatial Invaders',
      'Targets are floating all around you. Turn your whole body to aim, ' +
      'put one in the crosshair and tap to fire.', 'Start');
    state = 'idle';
    lastT = performance.now();
    raf = requestAnimationFrame(loop);
  }

  function exit() {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    state = 'idle';
    tracker.stop();
    AR.stopCamera(video);
  }

  function showOverlay(title, body, btn) {
    overTitle.textContent = title;
    overBody.textContent = body;
    overBtn.textContent = btn;
    overlay.classList.add('show');
  }

  function begin() {
    overlay.classList.remove('show');
    score = 0; shots = 0; hits = 0; combo = 0;
    targets = []; bursts = [];
    var h = cam.heading();
    for (var i = 0; i < 5; i++) targets.push(spawn(i === 0 ? null : h));
    endsAt = performance.now() + ROUND * 1000;
    state = 'playing';
    tone(300, 700, 0.18, 'triangle', 0.1);
  }

  /* ------------------------------------------------------------------
   *  Firing: the shot travels down the exact direction the back of the
   *  phone is facing. A hit is just "is the angle between the shot and
   *  the target smaller than the target looks?"
   * ----------------------------------------------------------------*/
  function fire() {
    if (state !== 'playing') return;
    shots++;
    var shot = cam.forward();
    var bestIdx = -1, bestErr = 1e9;

    for (var i = 0; i < targets.length; i++) {
      var t = targets[i];
      var err = AR.angleBetween(shot, targetDir(t));
      var radius = Math.atan(t.size / t.dist) * AR.RAD + 1.5;   // + a little mercy
      if (err < radius && err < bestErr) { bestErr = err; bestIdx = i; }
    }

    if (bestIdx < 0) {
      combo = 0;
      tone(180, 90, 0.09, 'sawtooth', 0.06);
      return;
    }

    var hit = targets[bestIdx];
    hits++; combo++;
    var accuracy = 1 - bestErr / (Math.atan(hit.size / hit.dist) * AR.RAD + 1.5);
    var points = Math.round((60 + 60 * accuracy + hit.dist * 6) * Math.min(combo, 5));
    score += points;
    if (score > best) best = score;

    bursts.push({ dir: targetDir(hit), life: 1, points: points, hue: hit.hue });
    tone(520 + combo * 60, 1300 + combo * 90, 0.16, 'square', 0.11);
    targets[bestIdx] = spawn(cam.heading());
  }

  /* ------------------------------------------------------------------
   *  Frame loop
   * ----------------------------------------------------------------*/
  function loop(now) {
    raf = requestAnimationFrame(loop);
    var dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;

    tracker.update();
    var c = AR.fitCanvas(canvas);
    var ctx = c.ctx;
    cam.setViewport(c.w, c.h);
    cam.matchVideo(video, 65);
    cam.setOrientation(tracker.R, tracker.screenAngle);
    ctx.clearRect(0, 0, c.w, c.h);

    if (state === 'playing') {
      var left = (endsAt - now) / 1000;
      if (left <= 0) { finish(); left = 0; }
      hudTime.textContent = left.toFixed(1) + 's';
      hudScore.textContent = score + (combo > 1 ? '  x' + Math.min(combo, 5) : '');
      drift(dt);
    }

    drawHorizonHints(ctx, c);
    drawTargets(ctx, now);
    drawBursts(ctx, dt);
    drawReticle(ctx, c);
    drawRadar(ctx, c);
  }

  function drift(dt) {
    for (var i = 0; i < targets.length; i++) {
      var t = targets[i];
      t.az = (t.az + t.vaz * dt + 360) % 360;
      t.el += t.vel * dt;
      if (t.el > 40 || t.el < -15) { t.vel *= -1; t.el = Math.max(-15, Math.min(40, t.el)); }
    }
  }

  function finish() {
    state = 'over';
    var acc = shots ? Math.round(hits / shots * 100) : 0;
    showOverlay('Time',
      score + ' points  ·  ' + hits + ' hits  ·  ' + acc + '% accuracy' +
      (best > score ? '   (best ' + best + ')' : ''), 'Play again');
    tone(600, 160, 0.5, 'triangle', 0.12);
  }

  /* ------------------------------------------------------------------
   *  Drawing
   * ----------------------------------------------------------------*/
  function drawHorizonHints(ctx, c) {
    var D = 50;
    for (var az = 0; az < 360; az += 6) {
      var s = cam.clipToScreen(AR.scale(AR.dirFromAzEl(az, 0), D),
                               AR.scale(AR.dirFromAzEl(az + 6, 0), D));
      if (!s) continue;
      ctx.globalAlpha = 0.18;
      ctx.strokeStyle = '#7fe7ff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(s[0][0], s[0][1]); ctx.lineTo(s[1][0], s[1][1]);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  function drawTargets(ctx, now) {
    var shot = cam.forward();
    for (var i = 0; i < targets.length; i++) {
      var t = targets[i];
      var p = cam.project(AR.scale(targetDir(t), t.dist));
      if (!p) continue;

      var r = cam.f * t.size / p.z;
      var pulse = 1 + 0.08 * Math.sin(now / 260 + t.phase);
      r *= pulse;
      var err = AR.angleBetween(shot, targetDir(t));
      var locked = err < Math.atan(t.size / t.dist) * AR.RAD + 1.5;
      var col = 'hsl(' + t.hue + ',100%,' + (locked ? 70 : 58) + '%)';

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.shadowColor = col;
      ctx.shadowBlur = locked ? 26 : 12;
      ctx.strokeStyle = col;
      ctx.lineWidth = locked ? 3.5 : 2;

      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 0.35;
      ctx.beginPath(); ctx.arc(0, 0, r * 0.55, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;

      // little rotating claws so it reads as a creature, not a circle
      var spin = now / 900 + t.phase;
      for (var k = 0; k < 4; k++) {
        var a = spin + k * Math.PI / 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 1.05, Math.sin(a) * r * 1.05);
        ctx.lineTo(Math.cos(a) * r * 1.45, Math.sin(a) * r * 1.45);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawBursts(ctx, dt) {
    for (var i = bursts.length - 1; i >= 0; i--) {
      var b = bursts[i];
      b.life -= dt * 1.6;
      if (b.life <= 0) { bursts.splice(i, 1); continue; }
      var p = cam.project(AR.scale(b.dir, 8));
      if (!p) continue;
      var k = 1 - b.life;
      ctx.globalAlpha = b.life;
      ctx.strokeStyle = 'hsl(' + b.hue + ',100%,70%)';
      ctx.lineWidth = 3 * b.life;
      ctx.beginPath(); ctx.arc(p.x, p.y, 10 + k * 70, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '700 18px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('+' + b.points, p.x, p.y - 20 - k * 40);
      ctx.globalAlpha = 1;
    }
  }

  function drawReticle(ctx, c) {
    var x = c.w / 2, y = c.h / 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    for (var k = 0; k < 4; k++) {
      var a = k * Math.PI / 2;
      ctx.moveTo(x + Math.cos(a) * 13, y + Math.sin(a) * 13);
      ctx.lineTo(x + Math.cos(a) * 22, y + Math.sin(a) * 22);
    }
    ctx.stroke();
  }

  /* A radar ring: where is everything relative to the way I am facing?
   * Without this you spin helplessly, which is a nice lesson in its own
   * right about designing for a 360-degree screen. */
  function drawRadar(ctx, c) {
    var R = 40, x = c.w / 2, y = c.h - R - 26;
    var head = cam.heading() * AR.DEG;

    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(127,231,255,0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // the wedge you can currently see
    var half = Math.atan((c.w / 2) / cam.f);
    ctx.fillStyle = 'rgba(127,231,255,0.16)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, R, -Math.PI / 2 - half, -Math.PI / 2 + half);
    ctx.closePath(); ctx.fill();

    for (var i = 0; i < targets.length; i++) {
      var rel = targets[i].az * AR.DEG - head - Math.PI / 2;
      ctx.fillStyle = 'hsl(' + targets[i].hue + ',100%,62%)';
      ctx.beginPath();
      ctx.arc(Math.cos(rel) * R * 0.72, Math.sin(rel) * R * 0.72, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#fff';
    ctx.font = '600 9px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('YOU', 0, 3);
    ctx.restore();
  }

  return { enter: enter, exit: exit };
})();
