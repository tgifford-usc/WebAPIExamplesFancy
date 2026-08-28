/* ============================================================================
 *  demo-photosphere.js  —  "Photo Sphere"
 * ----------------------------------------------------------------------------
 *  This is the one that answers the question properly.
 *
 *  A camera frame on its own is a flat rectangle of pixels. But if you also
 *  know WHICH WAY THE PHONE WAS POINTING when that frame arrived, every pixel
 *  in it stops being "pixel (120, 84)" and becomes "the light arriving from
 *  bearing 47.2 degrees, 11.6 degrees above the horizon".
 *
 *  Once pixels have real-world addresses you can file them. Sweep the phone
 *  around the room and we paint each frame into one shared panorama -- an
 *  equirectangular image, longitude across, latitude down, the same
 *  projection as a world map. Then we can play the sphere back and let you
 *  look around inside it.
 *
 *  That is Google Street View. That is a 360 video player. Two Web APIs and
 *  some trigonometry.
 * ==========================================================================*/

var PhotoSphere = (function () {
  'use strict';

  var EQW = 2048, EQH = 1024;      // the panorama: 360 across, 180 down
  var FOV = 65;                    // assumed camera field of view, long axis

  var video, overlay, viewCanvas, flatWrap, flatCanvas, statusEl, hintEl;
  var btnCapture, btnLook, btnFlat, btnReset;
  var tracker, capCam, viewCam, raf = null, started = false;

  var eqCtx, eqCanvas, eqImage, eqData, coverage;
  var rowWeight, totalWeight = 0, coveredWeight = 0;

  var work, workCtx, WW = 0, WH = 0;
  var mode = 'capture';            // capture | look | flat
  var capturing = false, lastCapDir = null, lastCapAt = 0, frames = 0;

  var viewData = null, viewW = 0, viewH = 0, rays = null, viewCtx = null;
  var statusTick = 0;

  /* ------------------------------------------------------------------
   *  Set up the empty sphere
   * ----------------------------------------------------------------*/
  function makeSphere() {
    eqCanvas = document.createElement('canvas');
    eqCanvas.width = EQW; eqCanvas.height = EQH;
    eqCtx = eqCanvas.getContext('2d', { willReadFrequently: true });
    eqImage = eqCtx.createImageData(EQW, EQH);
    eqData = eqImage.data;
    coverage = new Uint8Array(EQW * EQH);

    /* Rows near the poles cover far less of the real sphere than rows near
     * the equator, so weight the "how much have I captured?" figure by the
     * cosine of the latitude -- the same reason Greenland looks enormous on
     * a Mercator map. */
    rowWeight = new Float64Array(EQH);
    totalWeight = 0;
    for (var y = 0; y < EQH; y++) {
      var el = (90 - (y + 0.5) / EQH * 180) * AR.DEG;
      rowWeight[y] = Math.cos(el);
      totalWeight += rowWeight[y] * EQW;
    }
    coveredWeight = 0;
    frames = 0;
    lastCapDir = null;
  }

  /* ------------------------------------------------------------------
   *  THE STITCH
   * ------------------------------------------------------------------
   *  For every panorama pixel that this camera frame might cover:
   *      1. turn the pixel's position into a direction in the world
   *      2. rotate that direction into the phone's frame
   *      3. divide by depth to find which camera pixel saw it
   *      4. copy the colour across
   *
   *  Note the direction of travel: we walk over the DESTINATION and pull
   *  from the source. Doing it the other way (pushing source pixels out)
   *  leaves holes wherever the image stretches.
   * ----------------------------------------------------------------*/
  function captureFrame() {
    var vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return;

    // keep a small copy of the frame at roughly panorama resolution
    var aspect = vw / vh;
    var tw = aspect >= 1 ? 400 : Math.round(400 * aspect);
    var th = aspect >= 1 ? Math.round(400 / aspect) : 400;
    if (tw !== WW || th !== WH) {
      WW = tw; WH = th;
      work = document.createElement('canvas');
      work.width = WW; work.height = WH;
      workCtx = work.getContext('2d', { willReadFrequently: true });
    }
    workCtx.drawImage(video, 0, 0, WW, WH);
    var src = workCtx.getImageData(0, 0, WW, WH).data;

    // the camera's geometry, measured in these small-frame pixels
    var fw = (Math.max(WW, WH) / 2) / Math.tan(FOV * AR.DEG / 2);
    capCam.setViewport(WW, WH);
    capCam.f = fw;
    capCam.setOrientation(tracker.R, tracker.screenAngle);

    var R = capCam.R, cs = Math.cos(tracker.screenAngle * AR.DEG),
        sn = Math.sin(tracker.screenAngle * AR.DEG);
    var cxw = WW / 2, cyw = WH / 2;

    /* Which slice of the panorama could this frame possibly touch?
     * Only loop over that -- the other 95% of the sphere is untouched. */
    var ae = AR.azElFromDir(capCam.forward());
    var halfDiag = Math.atan(Math.sqrt(cxw * cxw + cyw * cyw) / fw) * AR.RAD + 2;
    var elMax = Math.min(90, ae.el + halfDiag), elMin = Math.max(-90, ae.el - halfDiag);
    var pole = Math.max(Math.abs(elMin), Math.abs(elMax));
    var azHalf = pole >= 84 ? 180
               : Math.min(180, halfDiag / Math.cos(pole * AR.DEG));

    var y0 = Math.max(0, Math.floor((90 - elMax) / 180 * EQH));
    var y1 = Math.min(EQH - 1, Math.ceil((90 - elMin) / 180 * EQH));
    var xc = Math.round(ae.az / 360 * EQW);
    var xr = Math.min(EQW / 2, Math.ceil(azHalf / 360 * EQW));

    // trig for each column of the slice, worked out once instead of per pixel
    var n = xr * 2 + 1;
    var sAz = new Float64Array(n), cAz = new Float64Array(n), xi = new Int32Array(n);
    for (var k = 0; k < n; k++) {
      var xw = ((xc - xr + k) % EQW + EQW) % EQW;
      xi[k] = xw;
      var az = (xw + 0.5) / EQW * 360 * AR.DEG;
      sAz[k] = Math.sin(az); cAz[k] = Math.cos(az);
    }

    for (var y = y0; y <= y1; y++) {
      var el = (90 - (y + 0.5) / EQH * 180) * AR.DEG;
      var cEl = Math.cos(el), sEl = Math.sin(el);
      var rowBase = y * EQW;

      for (var i = 0; i < n; i++) {
        // 1. panorama pixel -> a direction in the world
        var wx = sAz[i] * cEl, wy = cAz[i] * cEl, wz = sEl;

        // 2. world -> device (transpose of R) -> screen-aligned
        var dx = R[0] * wx + R[3] * wy + R[6] * wz;
        var dy = R[1] * wx + R[4] * wy + R[7] * wz;
        var dz = R[2] * wx + R[5] * wy + R[8] * wz;
        var sx = cs * dx - sn * dy;
        var sy = sn * dx + cs * dy;
        if (dz > -0.02) continue;                    // behind the camera

        // 3. the perspective divide: which camera pixel is this?
        var inv = 1 / -dz;
        var u = cxw + fw * sx * inv;
        var v = cyw - fw * sy * inv;
        if (u < 0 || v < 0 || u >= WW || v >= WH) continue;

        // soften the frame's edges so the seams between frames blur away
        var nx = (u - cxw) / cxw, ny = (v - cyw) / cyw;
        var rr = Math.abs(nx) > Math.abs(ny) ? Math.abs(nx) : Math.abs(ny);
        if (rr > 0.94) continue;
        var wgt = rr > 0.72 ? (0.94 - rr) / 0.22 : 1;

        // 4. copy the colour into the panorama
        var si = ((v | 0) * WW + (u | 0)) << 2;
        var idx = rowBase + xi[i];
        var di = idx << 2;
        var a = coverage[idx] ? 0.30 * wgt : 1;

        eqData[di]     += (src[si]     - eqData[di])     * a;
        eqData[di + 1] += (src[si + 1] - eqData[di + 1]) * a;
        eqData[di + 2] += (src[si + 2] - eqData[di + 2]) * a;
        eqData[di + 3] = 255;

        if (!coverage[idx]) {
          coverage[idx] = 1;
          coveredWeight += rowWeight[y];
        }
      }
    }

    frames++;
    lastCapDir = capCam.forward();
    blitDirty(xc, xr, y0, y1);
  }

  /* Push only the changed strip to the visible canvas. The strip can wrap
   * around the 0/360 seam, so it may take two calls. */
  function blitDirty(xc, xr, y0, y1) {
    var h = y1 - y0 + 1;
    var left = xc - xr, right = xc + xr;
    if (left < 0) {
      eqCtx.putImageData(eqImage, 0, 0, 0, y0, right + 1, h);
      eqCtx.putImageData(eqImage, 0, 0, EQW + left, y0, -left, h);
    } else if (right >= EQW) {
      eqCtx.putImageData(eqImage, 0, 0, left, y0, EQW - left, h);
      eqCtx.putImageData(eqImage, 0, 0, 0, y0, right - EQW + 1, h);
    } else {
      eqCtx.putImageData(eqImage, 0, 0, left, y0, xr * 2 + 1, h);
    }
  }

  /* ------------------------------------------------------------------
   *  PLAYBACK — look around inside the sphere you just built
   * ------------------------------------------------------------------
   *  Exactly the same maths, run backwards: for every screen pixel, work
   *  out which direction it looks along, then read that direction out of
   *  the panorama. The camera is off; everything you see is a memory.
   * ----------------------------------------------------------------*/
  function prepareRays(w, h, f) {
    viewW = w; viewH = h;
    rays = new Float32Array(w * h * 4);       // x, y, z, 1/length
    var i = 0;
    for (var py = 0; py < h; py++) {
      for (var px = 0; px < w; px++) {
        var x = (px + 0.5 - w / 2) / f;
        var y = -(py + 0.5 - h / 2) / f;
        var L = Math.sqrt(x * x + y * y + 1);
        rays[i++] = x; rays[i++] = y; rays[i++] = -1; rays[i++] = 1 / L;
      }
    }
  }

  function renderView() {
    var cssW = viewCanvas.clientWidth, cssH = viewCanvas.clientHeight;
    // deliberately low resolution: a quarter of a million atan2 calls per
    // frame in plain JavaScript is about the limit before it stops feeling live
    var scale = Math.min(1, 360 / Math.max(cssW, cssH));
    var w = Math.max(2, Math.round(cssW * scale)), h = Math.max(2, Math.round(cssH * scale));

    if (viewCanvas.width !== w || viewCanvas.height !== h || !rays) {
      viewCanvas.width = w; viewCanvas.height = h;
      viewCtx = viewCanvas.getContext('2d');
      viewData = viewCtx.createImageData(w, h);
      viewCam.setViewport(w, h).setFov(FOV);
      prepareRays(w, h, viewCam.f);
    }

    viewCam.setOrientation(tracker.R, tracker.screenAngle);
    var R = viewCam.R;
    var c = Math.cos(tracker.screenAngle * AR.DEG), s = Math.sin(tracker.screenAngle * AR.DEG);

    // fold "undo the screen rotation" and "device to world" into one matrix
    var m0 = R[0] * c - R[1] * s, m1 = R[0] * s + R[1] * c, m2 = R[2];
    var m3 = R[3] * c - R[4] * s, m4 = R[3] * s + R[4] * c, m5 = R[5];
    var m6 = R[6] * c - R[7] * s, m7 = R[6] * s + R[7] * c, m8 = R[8];

    var out = viewData.data, r = rays, o = 0, j = 0, total = w * h;
    var INV2PI = 1 / (Math.PI * 2), INVPI = 1 / Math.PI;

    for (var p = 0; p < total; p++) {
      var rx = r[j], ry = r[j + 1], rz = r[j + 2], invL = r[j + 3];
      j += 4;
      var wx = m0 * rx + m1 * ry + m2 * rz;
      var wy = m3 * rx + m4 * ry + m5 * rz;
      var wz = m6 * rx + m7 * ry + m8 * rz;

      var az = Math.atan2(wx, wy);
      if (az < 0) az += Math.PI * 2;
      var el = Math.asin(wz * invL);

      var sx = (az * INV2PI * EQW) | 0;
      var sy = ((0.5 - el * INVPI) * EQH) | 0;
      if (sy < 0) sy = 0; else if (sy >= EQH) sy = EQH - 1;
      var si = (sy * EQW + sx) << 2;

      if (eqData[si + 3]) {
        out[o] = eqData[si]; out[o + 1] = eqData[si + 1]; out[o + 2] = eqData[si + 2];
      } else {
        // faint grid so the un-photographed parts of the sphere read as "empty"
        var g = ((sx & 63) < 2 || (sy & 63) < 2) ? 46 : 22;
        out[o] = g; out[o + 1] = g; out[o + 2] = g + 8;
      }
      out[o + 3] = 255;
      o += 4;
    }
    viewCtx.putImageData(viewData, 0, 0);
  }

  /* ------------------------------------------------------------------
   *  Live overlay while capturing: a mini world-map showing what you have
   *  and have not yet swept over.
   * ----------------------------------------------------------------*/
  function drawOverlay() {
    var c = AR.fitCanvas(overlay);
    var ctx = c.ctx;
    ctx.clearRect(0, 0, c.w, c.h);

    var mw = Math.min(c.w - 32, 300), mh = mw / 2, mx = (c.w - mw) / 2, my = c.h - mh - 74;

    ctx.globalAlpha = 0.85;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(mx - 4, my - 4, mw + 8, mh + 8);
    ctx.drawImage(eqCanvas, mx, my, mw, mh);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(127,231,255,0.7)';
    ctx.lineWidth = 1;
    ctx.strokeRect(mx - 4, my - 4, mw + 8, mh + 8);

    // where the camera is pointing right now, on the mini-map
    var ae = AR.azElFromDir(capCam.forward());
    var px = mx + ae.az / 360 * mw;
    var py = my + (90 - ae.el) / 180 * mh;
    ctx.strokeStyle = '#ffdd57';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py, 7, 0, Math.PI * 2);
    ctx.stroke();

    // horizon line, for orientation
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.beginPath();
    ctx.moveTo(mx, my + mh / 2); ctx.lineTo(mx + mw, my + mh / 2);
    ctx.stroke();

    // a reticle in the middle of the real view
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath();
    ctx.arc(c.w / 2, c.h / 2 - 40, 22, 0, Math.PI * 2);
    ctx.stroke();
  }

  /* ------------------------------------------------------------------
   *  Lifecycle and controls
   * ----------------------------------------------------------------*/
  function enter() {
    video = document.getElementById('psVideo');
    overlay = document.getElementById('psOverlay');
    viewCanvas = document.getElementById('psView');
    flatWrap = document.getElementById('psFlatWrap');
    flatCanvas = document.getElementById('psFlat');
    statusEl = document.getElementById('psStatus');
    hintEl = document.getElementById('psHint');
    btnCapture = document.getElementById('psCapture');
    btnLook = document.getElementById('psLook');
    btnFlat = document.getElementById('psFlatBtn');
    btnReset = document.getElementById('psReset');

    if (!started) {
      started = true;
      capCam = new AR.Camera();
      viewCam = new AR.Camera();
      tracker = new AR.Tracker({ smoothing: 0.35 });
      makeSphere();

      btnCapture.addEventListener('click', toggleCapture);
      btnLook.addEventListener('click', function () { setMode('look'); });
      btnFlat.addEventListener('click', function () { setMode('flat'); });
      btnReset.addEventListener('click', function () {
        makeSphere();
        eqCtx.clearRect(0, 0, EQW, EQH);
        setMode('capture');
      });
    }

    tracker.start(document.getElementById('psPanel'));
    setMode('capture');
    raf = requestAnimationFrame(loop);
  }

  function exit() {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    capturing = false;
    tracker.stop();
    AR.stopCamera(video);
  }

  function setMode(m) {
    mode = m;
    capturing = false;
    btnCapture.textContent = 'Start sweeping';
    btnCapture.classList.remove('recording');

    document.getElementById('psPanel').setAttribute('data-mode', m);

    if (m === 'capture') {
      if (!video.srcObject) {
        AR.startCamera(video).catch(function (e) {
          hintEl.textContent = 'Camera unavailable (' + e.name + ')';
        });
      }
    } else {
      AR.stopCamera(video);
    }

    if (m === 'flat') {
      eqCtx.putImageData(eqImage, 0, 0);
      flatCanvas.width = EQW; flatCanvas.height = EQH;
      var fctx = flatCanvas.getContext('2d');
      fctx.fillStyle = '#101317';
      fctx.fillRect(0, 0, EQW, EQH);
      fctx.drawImage(eqCanvas, 0, 0);
    }
    if (m === 'look') rays = null;      // force the ray table to rebuild
    updateStatus();
  }

  function toggleCapture() {
    if (mode !== 'capture') { setMode('capture'); capturing = false; }
    capturing = !capturing;
    btnCapture.textContent = capturing ? 'Stop' : 'Start sweeping';
    btnCapture.classList.toggle('recording', capturing);
    if (capturing) lastCapAt = 0;
  }

  function updateStatus() {
    var pct = totalWeight ? (coveredWeight / totalWeight * 100) : 0;
    statusEl.textContent = pct.toFixed(1) + '% of the sphere  ·  ' + frames + ' frames';
    if (mode === 'capture') {
      hintEl.textContent = capturing
        ? 'Sweep slowly — side to side, then up and down. Stay on the spot; turn, don’t walk.'
        : 'Point at something interesting and press Start.';
    } else if (mode === 'look') {
      hintEl.textContent = 'Camera is off. Everything you can see is stored pixels, replayed by tilt alone.';
    } else {
      hintEl.textContent = 'The sphere unrolled: across is compass bearing, down is angle below the sky.';
    }
  }

  function loop(now) {
    raf = requestAnimationFrame(loop);
    tracker.update();

    if (mode === 'capture') {
      capCam.setOrientation(tracker.R, tracker.screenAngle);

      /* Only take a frame once the phone has actually moved. Sitting still
       * and hammering the same pixels wastes work and muddies the blend. */
      if (capturing && now - lastCapAt > 110) {
        var fwd = capCam.forward();
        if (!lastCapDir || AR.angleBetween(fwd, lastCapDir) > 5 || now - lastCapAt > 900) {
          captureFrame();
          lastCapAt = now;
        }
      }
      drawOverlay();
      if (++statusTick % 10 === 0) updateStatus();
    } else if (mode === 'look') {
      renderView();
    }
  }

  return { enter: enter, exit: exit };
})();
