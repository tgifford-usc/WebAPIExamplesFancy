/* ============================================================================
 *  demo-magicwindow.js  —  "Magic Window"
 * ----------------------------------------------------------------------------
 *  The camera shows the real room. On top of it we draw a floor grid, a
 *  compass, and some floating objects -- and they STAY WHERE THEY ARE while
 *  you turn around. Tap the screen to leave a pin on a real object, spin on
 *  the spot, and the pin is still stuck to it when you come back.
 *
 *  Nothing here knows what the camera is looking at. There is no image
 *  recognition, no tracking, no machine learning. All we know is which way
 *  the phone is pointing -- and that turns out to be enough.
 * ==========================================================================*/

var MagicWindow = (function () {
  'use strict';

  var video, canvas, hud, toast, fovInput, fovLabel;
  var tracker, cam, raf = null, pins = [], started = false, hintShown = false;
  var fov = 65;
  var EYE = -1.5;          // the floor is 1.5 m below the phone

  /* ------------------------------------------------------------------
   *  Some things to look at. A "mesh" is a bag of corners plus a list of
   *  which corners to join up with a line -- the simplest 3D model format
   *  there is, and enough to look convincing.
   * ----------------------------------------------------------------*/
  function cubeMesh(s) {
    var v = [], e = [];
    for (var i = 0; i < 8; i++) {
      v.push([(i & 1 ? s : -s), (i & 2 ? s : -s), (i & 4 ? s : -s)]);
    }
    for (var a = 0; a < 8; a++) {
      for (var b = a + 1; b < 8; b++) {
        // join corners that differ in exactly one coordinate = the 12 edges
        var diff = a ^ b;
        if (diff === 1 || diff === 2 || diff === 4) e.push([a, b]);
      }
    }
    return { verts: v, edges: e };
  }

  function octahedronMesh(s) {
    var v = [[s, 0, 0], [-s, 0, 0], [0, s, 0], [0, -s, 0], [0, 0, s], [0, 0, -s]];
    var e = [];
    for (var i = 0; i < 4; i++) {
      e.push([i, 4], [i, 5]);
    }
    e.push([0, 2], [2, 1], [1, 3], [3, 0]);
    return { verts: v, edges: e };
  }

  function ringMesh(r, n) {
    var v = [], e = [];
    for (var i = 0; i < n; i++) {
      var t = i / n * Math.PI * 2;
      v.push([Math.cos(t) * r, 0, Math.sin(t) * r]);
      e.push([i, (i + 1) % n]);
    }
    for (var j = 0; j < n; j++) {
      var u = j / n * Math.PI * 2;
      v.push([Math.cos(u) * r * 0.6, 0, Math.sin(u) * r * 0.6]);
      e.push([n + j, n + (j + 1) % n]);
    }
    return { verts: v, edges: e };
  }

  /* Each object sits at a fixed compass bearing and distance, and slowly
   * spins on the spot so you can see it really is three-dimensional. */
  var objects = [
    { name: 'CUBE',   az: 0,   el: 8,  dist: 6, mesh: cubeMesh(0.7),        hue: 190, spin: 0.35 },
    { name: 'OCTA',   az: 120, el: 4,  dist: 7, mesh: octahedronMesh(1.0),  hue: 45,  spin: -0.5 },
    { name: 'PORTAL', az: 240, el: 10, dist: 6, mesh: ringMesh(1.4, 28),    hue: 320, spin: 0.25 }
  ];

  /* ------------------------------------------------------------------
   *  Lifecycle
   * ----------------------------------------------------------------*/
  function enter() {
    video = document.getElementById('mwVideo');
    canvas = document.getElementById('mwCanvas');
    hud = document.getElementById('mwHud');
    toast = document.getElementById('mwToast');
    fovInput = document.getElementById('mwFov');
    fovLabel = document.getElementById('mwFovLabel');

    if (!started) {
      started = true;
      cam = new AR.Camera();
      tracker = new AR.Tracker();

      canvas.addEventListener('pointerdown', dropPin);
      document.getElementById('mwRecentre').addEventListener('click', function () {
        tracker.recentre(cam);
        flash('North is now wherever you are pointing');
      });
      document.getElementById('mwClear').addEventListener('click', function () {
        pins = [];
        flash('Pins cleared');
      });
      fovInput.addEventListener('input', function () {
        fov = +fovInput.value;
        fovLabel.textContent = fov + '°';
      });
    }

    tracker.start(canvas);
    AR.startCamera(video).catch(function (err) {
      flash('No camera: ' + err.name + ' — the overlay still works', 6000);
    });

    if (!hintShown) {
      hintShown = true;
      flash('Tap anywhere to pin a marker to what you are pointing at', 5000);
    }
    raf = requestAnimationFrame(draw);
  }

  function exit() {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    tracker.stop();
    AR.stopCamera(video);
  }

  function flash(msg, ms) {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(flash._t);
    flash._t = setTimeout(function () { toast.classList.remove('show'); }, ms || 2200);
  }

  /* A tap gives us a pixel. `unproject` turns that pixel back into a
   * direction in the real world -- and a direction is all a pin needs. */
  function dropPin(e) {
    var r = canvas.getBoundingClientRect();
    var dir = cam.unproject(e.clientX - r.left, e.clientY - r.top);
    pins.push({ dir: dir, n: pins.length + 1, hue: (pins.length * 47) % 360, born: performance.now() });
  }

  /* ------------------------------------------------------------------
   *  Drawing
   * ----------------------------------------------------------------*/
  function draw(now) {
    raf = requestAnimationFrame(draw);
    tracker.update();

    var c = AR.fitCanvas(canvas);
    var ctx = c.ctx;
    cam.setViewport(c.w, c.h);
    cam.matchVideo(video, fov);
    cam.setOrientation(tracker.R, tracker.screenAngle);

    ctx.clearRect(0, 0, c.w, c.h);
    ctx.lineCap = 'round';

    drawFloor(ctx);
    drawHorizon(ctx, c);
    for (var i = 0; i < objects.length; i++) drawObject(ctx, objects[i], now / 1000);
    drawPins(ctx, now);
    drawReticle(ctx, c);
    updateHud();
  }

  function seg(ctx, p0, p1, alpha, width, colour) {
    var s = cam.clipToScreen(p0, p1);
    if (!s) return;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(s[0][0], s[0][1]);
    ctx.lineTo(s[1][0], s[1][1]);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /* A grid on the floor. This is the bit that convinces people: a flat plane
   * 1.5 m below the phone, drawn in perspective, reads instantly as "the
   * ground" even though the app has no idea where the real floor is. */
  function drawFloor(ctx) {
    var R = 8, step = 1;
    for (var i = -R; i <= R; i += step) {
      for (var j = -R; j < R; j += 2) {
        var fade = 1 - Math.sqrt(i * i + j * j) / (R * 1.5);
        if (fade <= 0) continue;
        var a = fade * 0.5;
        seg(ctx, [i, j, EYE], [i, j + 2, EYE], a, 1.2, '#5fd0ff');
        seg(ctx, [j, i, EYE], [j + 2, i, EYE], a, 1.2, '#5fd0ff');
      }
    }
  }

  /* The horizon, plus compass ticks. Drawn at "infinity" -- a long way off,
   * so it never moves relative to you no matter how you turn. */
  function drawHorizon(ctx, c) {
    var D = 60;
    for (var az = 0; az < 360; az += 3) {
      var p0 = AR.scale(AR.dirFromAzEl(az, 0), D);
      var p1 = AR.scale(AR.dirFromAzEl(az + 3, 0), D);
      seg(ctx, p0, p1, 0.35, 1.5, '#ffffff');
    }

    var names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
    for (var a = 0; a < 360; a += 15) {
      var big = (a % 45 === 0);
      var tick = cam.project(AR.scale(AR.dirFromAzEl(a, 0), D));
      if (!tick) continue;
      var h = big ? 16 : 8;
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = big ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(tick.x, tick.y - h);
      ctx.lineTo(tick.x, tick.y + h);
      ctx.stroke();
      if (big) {
        ctx.fillStyle = a === 0 ? '#ff5d5d' : 'rgba(255,255,255,0.9)';
        ctx.font = (a % 90 === 0 ? '600 20px' : '500 14px') + ' ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(names[a], tick.x, tick.y - 24);
      }
    }
  }

  function drawObject(ctx, o, t) {
    var centre = AR.scale(AR.dirFromAzEl(o.az, o.el), o.dist);
    var ang = t * o.spin;
    var ca = Math.cos(ang), sa = Math.sin(ang);
    var m = o.mesh;
    var pts = new Array(m.verts.length);

    for (var i = 0; i < m.verts.length; i++) {
      var v = m.verts[i];
      // spin the model about its own vertical axis, then move it into place
      pts[i] = [centre[0] + v[0] * ca - v[1] * sa,
                centre[1] + v[0] * sa + v[1] * ca,
                centre[2] + v[2]];
    }

    ctx.shadowColor = 'hsl(' + o.hue + ',100%,60%)';
    ctx.shadowBlur = 12;
    for (var e = 0; e < m.edges.length; e++) {
      seg(ctx, pts[m.edges[e][0]], pts[m.edges[e][1]], 0.95, 2,
          'hsl(' + o.hue + ',100%,68%)');
    }
    ctx.shadowBlur = 0;

    var p = cam.project(centre);
    if (p) {
      ctx.fillStyle = 'hsl(' + o.hue + ',100%,75%)';
      ctx.font = '600 12px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(o.name + '  ' + o.dist + 'm', p.x, p.y + 46);
    }
  }

  function drawPins(ctx, now) {
    for (var i = 0; i < pins.length; i++) {
      var pin = pins[i];
      var p = cam.project(AR.scale(pin.dir, 10));
      if (!p) continue;
      var age = (now - pin.born) / 260;
      var pop = age < 1 ? 1 + (1 - age) * 1.6 : 1;
      var col = 'hsl(' + pin.hue + ',95%,62%)';
      var b = AR.azElFromDir(pin.dir);

      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 13 * pop, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '600 12px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('#' + pin.n + '  ' + (Math.round(b.az) % 360) + '° / ' +
                   (b.el >= 0 ? '+' : '') + Math.round(b.el) + '°',
                   p.x + 20, p.y + 4);
    }
  }

  function drawReticle(ctx, c) {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(c.w / 2, c.h / 2, 9, 0, Math.PI * 2);
    ctx.moveTo(c.w / 2 - 18, c.h / 2); ctx.lineTo(c.w / 2 - 12, c.h / 2);
    ctx.moveTo(c.w / 2 + 12, c.h / 2); ctx.lineTo(c.w / 2 + 18, c.h / 2);
    ctx.moveTo(c.w / 2, c.h / 2 - 18); ctx.lineTo(c.w / 2, c.h / 2 - 12);
    ctx.moveTo(c.w / 2, c.h / 2 + 12); ctx.lineTo(c.w / 2, c.h / 2 + 18);
    ctx.stroke();
  }

  var CARD = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
              'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

  function updateHud() {
    var h = cam.heading(), el = cam.elevation();
    var mode = tracker.simulated ? 'simulated (drag to look)'
             : tracker.absolute ? 'compass-locked' : 'relative heading';
    hud.innerHTML =
      '<b>' + CARD[Math.round(h / 22.5) % 16] + '</b> ' + (Math.round(h) % 360) + '°' +
      '<span>tilt ' + (el >= 0 ? '+' : '') + Math.round(el) + '°</span>' +
      '<span>' + mode + '</span>' +
      '<span>' + pins.length + ' pin' + (pins.length === 1 ? '' : 's') + '</span>';
  }

  return { enter: enter, exit: exit };
})();
