/* ============================================================================
 *  ar-core.js  —  the bridge between "boring sensor numbers" and AR
 * ----------------------------------------------------------------------------
 *  There is no library here. No WebXR, no WebGL, no WASM, no marker tracking.
 *  Everything below is arithmetic you already know: sines, cosines, a 3x3
 *  matrix, and one division.
 *
 *  Two Web APIs go in:
 *      DeviceOrientationEvent  ->  three angles: which way is the phone facing?
 *      getUserMedia            ->  a video frame: what is the camera seeing?
 *
 *  Augmented reality comes out. The whole trick is this:
 *
 *      If you know which way the camera is pointing, you can work out WHERE ON
 *      THE SCREEN any direction in the real world would appear -- and draw
 *      something there.
 *
 *  That's it. That's AR (the "3 degrees of freedom" kind). The expensive
 *  libraries add the ability to know where you ARE, not just which way you
 *  are FACING. We can do a surprising amount without that.
 * ==========================================================================*/

var AR = (function () {
  'use strict';

  var DEG = Math.PI / 180;
  var RAD = 180 / Math.PI;

  /* ------------------------------------------------------------------------
   *  COORDINATE FRAMES  (worth drawing on the whiteboard)
   * ------------------------------------------------------------------------
   *  WORLD frame (the Earth):        x = East,  y = North,  z = Up
   *  DEVICE frame (the phone):       x = right edge of the screen
   *                                  y = top edge of the screen
   *                                  z = straight out of the glass, at your face
   *
   *  So the REAR camera looks down the device's -z axis.
   * ----------------------------------------------------------------------*/

  /* Vector helpers. A vector is just an array of three numbers. */
  function vec(x, y, z) { return [x, y, z]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0]];
  }
  function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function length(a) { return Math.sqrt(dot(a, a)); }
  function normalise(a) {
    var L = length(a);
    return L > 1e-9 ? [a[0] / L, a[1] / L, a[2] / L] : [0, 0, 0];
  }

  /* Matrices are flat arrays of 9 numbers, read left-to-right, top-to-bottom:
   *      [ m0 m1 m2 ]
   *      [ m3 m4 m5 ]
   *      [ m6 m7 m8 ]                                                       */
  function identity() { return [1, 0, 0, 0, 1, 0, 0, 0, 1]; }

  function mulVec(m, v) {
    return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
            m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
            m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  }

  /* For a rotation matrix, the transpose IS the inverse. That is a genuinely
   * useful fact: undoing a rotation costs nothing but reading the numbers in a
   * different order.                                                        */
  function mulVecT(m, v) {
    return [m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
            m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
            m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
  }

  /* ------------------------------------------------------------------------
   *  THE ONE IMPORTANT FUNCTION
   * ------------------------------------------------------------------------
   *  DeviceOrientationEvent hands you three angles, and the spec defines
   *  exactly what they mean: apply them in the order Z, then X', then Y''.
   *
   *      alpha : rotation about z (up)     -- "which compass direction"
   *      beta  : rotation about x (right)  -- "how far tipped forward/back"
   *      gamma : rotation about y (top)    -- "how far rolled left/right"
   *
   *  Multiply those three rotations together and you get a single matrix R
   *  that converts DEVICE coordinates into WORLD coordinates.
   *
   *      R = Rz(alpha) . Rx(beta) . Ry(gamma)
   *
   *  The expansion below is that product, multiplied out by hand so we do 9
   *  multiplications per frame instead of 54.
   * ----------------------------------------------------------------------*/
  function rotationMatrix(alphaDeg, betaDeg, gammaDeg) {
    var a = alphaDeg * DEG, b = betaDeg * DEG, g = gammaDeg * DEG;
    var cA = Math.cos(a), sA = Math.sin(a);
    var cB = Math.cos(b), sB = Math.sin(b);
    var cG = Math.cos(g), sG = Math.sin(g);

    return [
      cA * cG - sA * sB * sG,   -sA * cB,   cA * sG + sA * sB * cG,
      sA * cG + cA * sB * sG,    cA * cB,   sA * sG - cA * sB * cG,
      -cB * sG,                  sB,        cB * cG
    ];
  }

  /* Sensor readings are noisy, so we ease the matrix towards each new reading
   * instead of snapping to it. Blending two rotation matrices naively bends
   * them out of shape, so we straighten the result afterwards (Gram-Schmidt:
   * make the columns unit length and at right angles again). Smoothing the
   * MATRIX rather than the ANGLES also sidesteps gimbal lock -- which happens
   * exactly when you hold the phone up to look at something, i.e. always. */
  function blendInto(dst, src, k) {
    for (var i = 0; i < 9; i++) dst[i] += (src[i] - dst[i]) * k;
    orthonormalise(dst);
  }

  function orthonormalise(m) {
    var c0 = normalise([m[0], m[3], m[6]]);
    var c1 = [m[1], m[4], m[7]];
    var d = dot(c1, c0);
    c1 = normalise([c1[0] - d * c0[0], c1[1] - d * c0[1], c1[2] - d * c0[2]]);
    var c2 = cross(c0, c1);
    m[0] = c0[0]; m[3] = c0[1]; m[6] = c0[2];
    m[1] = c1[0]; m[4] = c1[1]; m[7] = c1[2];
    m[2] = c2[0]; m[5] = c2[1]; m[8] = c2[2];
    return m;
  }

  /* ------------------------------------------------------------------------
   *  Directions as compass bearings
   * ------------------------------------------------------------------------
   *  azimuth   = degrees clockwise from North (0 = N, 90 = E, 180 = S)
   *  elevation = degrees above the horizon (+90 = straight up)
   * ----------------------------------------------------------------------*/
  function dirFromAzEl(azDeg, elDeg) {
    var az = azDeg * DEG, el = elDeg * DEG;
    var c = Math.cos(el);
    return [Math.sin(az) * c, Math.cos(az) * c, Math.sin(el)];
  }

  function azElFromDir(v) {
    var n = normalise(v);
    return {
      az: (Math.atan2(n[0], n[1]) * RAD + 360) % 360,
      el: Math.asin(Math.max(-1, Math.min(1, n[2]))) * RAD
    };
  }

  /* Angle between two unit vectors, in degrees. Used for "did I shoot it?" */
  function angleBetween(a, b) {
    return Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * RAD;
  }

  /* ========================================================================
   *  Camera — turns a point in the world into a pixel on the screen
   * ======================================================================*/
  function Camera() {
    this.R = identity();        // device -> world
    this.screenAngle = 0;       // the UI rotates when you turn the phone
    this._c = 1; this._s = 0;
    this.width = 1; this.height = 1;
    this.cx = 0.5; this.cy = 0.5;
    this.f = 1;                 // focal length, in screen pixels
    this.near = 0.05;
  }

  Camera.prototype.setViewport = function (w, h) {
    this.width = w; this.height = h;
    this.cx = w / 2; this.cy = h / 2;
    return this;
  };

  Camera.prototype.setOrientation = function (R, screenAngleDeg) {
    this.R = R;
    this.screenAngle = screenAngleDeg;
    var t = screenAngleDeg * DEG;
    this._c = Math.cos(t); this._s = Math.sin(t);
    return this;
  };

  /* ----------------------------------------------------------------------
   *  Focal length: the single number that decides how "zoomed in" our drawn
   *  overlay is. Get it wrong and the virtual objects slide against the real
   *  world as you turn -- the classic bad-AR wobble.
   *
   *      f = (half the image width) / tan(half the field of view)
   *
   *  A phone's rear camera is usually 60-70 degrees across its long axis.
   *  Browsers won't tell us, so we assume, and let the user nudge it.
   * --------------------------------------------------------------------*/
  Camera.prototype.setFov = function (fovDeg) {
    var longSide = Math.max(this.width, this.height);
    this.f = (longSide / 2) / Math.tan(fovDeg * DEG / 2);
    return this;
  };

  /* The <video> is displayed with `object-fit: cover`, so it is scaled up
   * until it fills the screen and the overflow is cropped. To keep our
   * overlay aligned with the picture we have to apply the same scale. */
  Camera.prototype.matchVideo = function (video, fovDeg) {
    var vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return this.setFov(fovDeg);
    var fVideo = (Math.max(vw, vh) / 2) / Math.tan(fovDeg * DEG / 2);
    var cover = Math.max(this.width / vw, this.height / vh);
    this.f = fVideo * cover;
    return this;
  };

  /* World point -> camera space (x right, y up, z BEHIND you is positive,
   * so anything you can see has a negative z). */
  Camera.prototype.toCamera = function (p, out) {
    var R = this.R;
    var dx = R[0] * p[0] + R[3] * p[1] + R[6] * p[2];   // world -> device
    var dy = R[1] * p[0] + R[4] * p[1] + R[7] * p[2];   // (R transposed)
    var dz = R[2] * p[0] + R[5] * p[1] + R[8] * p[2];
    out = out || [0, 0, 0];
    out[0] = this._c * dx - this._s * dy;               // device -> screen
    out[1] = this._s * dx + this._c * dy;
    out[2] = dz;
    return out;
  };

  /* Camera space -> pixels. THIS is the perspective divide: things further
   * away (bigger -z) get divided by a bigger number, so they move less and
   * appear smaller. One division is the entire illusion of depth. */
  Camera.prototype.toScreen = function (c, out) {
    var invZ = 1 / -c[2];
    out = out || [0, 0];
    out[0] = this.cx + this.f * c[0] * invZ;
    out[1] = this.cy - this.f * c[1] * invZ;   // screen y grows downwards
    return out;
  };

  /* Convenience: world point straight to pixels, or null if it is behind us. */
  Camera.prototype.project = function (p) {
    var c = this.toCamera(p);
    if (c[2] > -this.near) return null;
    var s = this.toScreen(c);
    return { x: s[0], y: s[1], dist: length(p), z: -c[2] };
  };

  /* The reverse question, and the one that makes the demos feel magic:
   * "the user just tapped THERE -- which direction in the real world is that?"
   */
  Camera.prototype.unproject = function (px, py) {
    var x = (px - this.cx) / this.f;
    var y = -(py - this.cy) / this.f;
    var dx = this._c * x + this._s * y;      // screen -> device (rotate back)
    var dy = -this._s * x + this._c * y;
    return normalise(mulVec(this.R, [dx, dy, -1]));
  };

  /* Which way is the back of the phone pointing, in world terms? */
  Camera.prototype.forward = function () {
    var R = this.R;
    return [-R[2], -R[5], -R[8]];
  };
  Camera.prototype.heading = function () {
    var f = this.forward();
    return (Math.atan2(f[0], f[1]) * RAD + 360) % 360;
  };
  Camera.prototype.elevation = function () {
    return Math.asin(Math.max(-1, Math.min(1, this.forward()[2]))) * RAD;
  };

  /* A line between two points may be half in front of you and half behind.
   * Drawing it without cutting it at the "near plane" produces spectacular
   * garbage, so: clip first, then project. */
  Camera.prototype.clipToScreen = function (p0, p1) {
    var a = this.toCamera(p0, [0, 0, 0]);
    var b = this.toCamera(p1, [0, 0, 0]);
    var near = -this.near;
    if (a[2] > near && b[2] > near) return null;          // both behind
    if (a[2] > near || b[2] > near) {
      var t = (near - a[2]) / (b[2] - a[2]);
      var cut = [a[0] + (b[0] - a[0]) * t,
                 a[1] + (b[1] - a[1]) * t, near];
      if (a[2] > near) a = cut; else b = cut;
    }
    return [this.toScreen(a), this.toScreen(b)];
  };

  /* ========================================================================
   *  Tracker — keeps a live rotation matrix up to date
   * ------------------------------------------------------------------------
   *  Handles the four annoying realities of the orientation API:
   *    1. iOS needs explicit permission, asked from inside a tap.
   *    2. "alpha" is compass-true on some devices and arbitrary on others.
   *    3. The angles are relative to the phone's NATURAL orientation, so when
   *       the UI rotates to landscape we have to rotate our maths to match.
   *    4. Laptops have no sensor at all, so we let the mouse pretend.
   * ======================================================================*/
  function Tracker(opts) {
    opts = opts || {};
    this.smoothing = opts.smoothing == null ? 0.30 : opts.smoothing;
    this.alpha = 0; this.beta = 80; this.gamma = 0;
    this.alphaOffset = 0;
    this.absolute = false;
    this.hasSensor = false;
    this.simulated = false;
    this.screenAngle = readScreenAngle();
    this.R = rotationMatrix(0, 80, 0);
    this._target = rotationMatrix(0, 80, 0);
    this._sawAbsolute = false;
    this._first = true;
    this._bound = null;
  }

  function readScreenAngle() {
    if (window.screen && window.screen.orientation &&
        typeof window.screen.orientation.angle === 'number') {
      return window.screen.orientation.angle;
    }
    return window.orientation || 0;
  }

  /* iOS 13+ will not send a single event until you ask, and you may only ask
   * from inside a real user gesture (a tap). Call this from a click handler. */
  Tracker.requestPermission = function () {
    if (typeof DeviceOrientationEvent !== 'undefined' &&
        typeof DeviceOrientationEvent.requestPermission === 'function') {
      return DeviceOrientationEvent.requestPermission()
        .then(function (r) { return r === 'granted'; })
        .catch(function () { return false; });
    }
    return Promise.resolve(true);   // everyone else just works
  };

  Tracker.prototype.start = function (simulateTarget) {
    var self = this;
    if (this._bound) return;

    var onAbsolute = function (e) { self._read(e, true); };
    var onRelative = function (e) { self._read(e, false); };
    var onScreen = function () { self.screenAngle = readScreenAngle(); };

    if ('ondeviceorientationabsolute' in window) {
      window.addEventListener('deviceorientationabsolute', onAbsolute);
    }
    window.addEventListener('deviceorientation', onRelative);
    window.addEventListener('orientationchange', onScreen);
    if (window.screen && window.screen.orientation) {
      window.screen.orientation.addEventListener('change', onScreen);
    }

    this._bound = function () {
      window.removeEventListener('deviceorientationabsolute', onAbsolute);
      window.removeEventListener('deviceorientation', onRelative);
      window.removeEventListener('orientationchange', onScreen);
      if (window.screen && window.screen.orientation) {
        window.screen.orientation.removeEventListener('change', onScreen);
      }
      if (self._unsim) { self._unsim(); self._unsim = null; }
    };

    /* No events after a second? Assume a desktop and let the mouse drive. */
    setTimeout(function () {
      if (!self.hasSensor && simulateTarget) self.simulate(simulateTarget);
    }, 1000);
  };

  Tracker.prototype.stop = function () {
    if (this._bound) { this._bound(); this._bound = null; }
  };

  Tracker.prototype._read = function (e, isAbsoluteEvent) {
    if (e.alpha === null || e.alpha === undefined) return;
    this.hasSensor = true;
    this.simulated = false;

    var alpha = e.alpha;

    /* Safari doesn't fire the "absolute" event, but it does hand us a real
     * compass heading -- the direction the TOP of the phone points, clockwise
     * from north. alpha runs the other way, hence the subtraction. */
    if (typeof e.webkitCompassHeading === 'number' && !isNaN(e.webkitCompassHeading)) {
      alpha = 360 - e.webkitCompassHeading;
      this.absolute = true;
    } else if (isAbsoluteEvent || e.absolute === true) {
      this._sawAbsolute = this._sawAbsolute || isAbsoluteEvent;
      this.absolute = true;
    } else if (this._sawAbsolute) {
      return;   // an absolute source exists; ignore the drifting one
    }

    this.alpha = alpha; this.beta = e.beta || 0; this.gamma = e.gamma || 0;
    this._target = rotationMatrix(this.alpha + this.alphaOffset, this.beta, this.gamma);
    if (this._first) { this.R = this._target.slice(); this._first = false; }
  };

  /* Desktop fallback: drag to look around. Not a toy -- it is how you develop
   * any of this without holding a phone in one hand. */
  Tracker.prototype.simulate = function (el) {
    if (this._unsim || !el) return;
    var self = this, dragging = false, lastX = 0, lastY = 0;
    this.simulated = true;

    function down(e) { dragging = true; lastX = e.clientX; lastY = e.clientY; }
    function move(e) {
      if (!dragging) return;
      self.alpha = (self.alpha + (e.clientX - lastX) * 0.3 + 360) % 360;
      self.beta = Math.max(-20, Math.min(160, self.beta - (e.clientY - lastY) * 0.3));
      lastX = e.clientX; lastY = e.clientY;
      self._target = rotationMatrix(self.alpha + self.alphaOffset, self.beta, self.gamma);
    }
    function up() { dragging = false; }

    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    this._unsim = function () {
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  };

  /* Call once per animation frame. */
  Tracker.prototype.update = function () {
    blendInto(this.R, this._target, this.smoothing);
    return this.R;
  };

  /* "Call whatever I am looking at right now North." Useful when the compass
   * is uncalibrated, or indoors where magnetic north is a work of fiction. */
  Tracker.prototype.recentre = function (camera) {
    this.alphaOffset = (this.alphaOffset + camera.heading()) % 360;
    this._target = rotationMatrix(this.alpha + this.alphaOffset, this.beta, this.gamma);
    this.R = this._target.slice();
  };

  /* ========================================================================
   *  Camera stream helpers
   * ======================================================================*/
  function startCamera(video) {
    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },   // the REAR camera, please
        width: { ideal: 1280 },
        height: { ideal: 720 }
      }
    }).then(function (stream) {
      video.srcObject = stream;
      video.setAttribute('playsinline', '');
      video.muted = true;
      return video.play().then(function () { return stream; });
    });
  }

  function stopCamera(video) {
    var s = video.srcObject;
    if (s) s.getTracks().forEach(function (t) { t.stop(); });
    video.srcObject = null;
  }

  /* Canvas sizing that survives retina screens: the canvas gets more real
   * pixels than CSS pixels, and we scale the drawing context to match so all
   * our drawing code can keep thinking in CSS pixels. */
  function fitCanvas(canvas) {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = canvas.clientWidth || window.innerWidth;
    var h = canvas.clientHeight || window.innerHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h, dpr: dpr };
  }

  return {
    DEG: DEG, RAD: RAD,
    vec: vec, dot: dot, cross: cross, add: add, scale: scale,
    length: length, normalise: normalise,
    identity: identity, mulVec: mulVec, mulVecT: mulVecT,
    rotationMatrix: rotationMatrix, orthonormalise: orthonormalise,
    dirFromAzEl: dirFromAzEl, azElFromDir: azElFromDir, angleBetween: angleBetween,
    Camera: Camera, Tracker: Tracker,
    startCamera: startCamera, stopCamera: stopCamera, fitCanvas: fitCanvas
  };
})();
