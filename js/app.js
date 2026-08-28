/* ============================================================================
 *  app.js  —  navigation, plus the two plain "here is the raw data" examples
 * ==========================================================================*/

var App = (function () {
  'use strict';

  var panels = {}, current = null;

  function register(id, handlers) { panels[id] = handlers || {}; }

  function show(id) {
    if (current === id) return;
    if (current && panels[current] && panels[current].exit) panels[current].exit();

    var all = document.querySelectorAll('.panel');
    for (var i = 0; i < all.length; i++) {
      all[i].classList.toggle('active', all[i].id === id);
    }
    document.getElementById('homeNav').classList.toggle('show', id !== 'menuPanel');
    current = id;
    if (panels[id] && panels[id].enter) panels[id].enter();
  }

  function init() {
    var buttons = document.querySelectorAll('[data-panel]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].addEventListener('click', function () {
        var target = this.getAttribute('data-panel');
        /* iOS will not deliver a single orientation event until you ask, and
         * you may only ask from inside a real tap -- so we ask here, on the
         * way in, rather than later when it would be silently ignored. */
        AR.Tracker.requestPermission().then(function () { show(target); });
      });
    }
    document.getElementById('homeButton').addEventListener('click', function () {
      show('menuPanel');
    });
    show('menuPanel');
  }

  return { register: register, show: show, init: init };
})();


/* ----------------------------------------------------------------------------
 *  EXAMPLE 1 — Device Orientation, unadorned
 *  Three numbers, sixty times a second. This is genuinely all the API gives
 *  you. Everything in the "what you can build" half of the menu is made out
 *  of nothing but these.
 * --------------------------------------------------------------------------*/
(function () {
  var a, b, g, note, listening = false;

  function onOrientation(e) {
    a.textContent = e.alpha === null ? '—' : Math.round(e.alpha) + '°';
    b.textContent = e.beta === null ? '—' : Math.round(e.beta) + '°';
    g.textContent = e.gamma === null ? '—' : Math.round(e.gamma) + '°';
    note.textContent = e.absolute ? 'absolute (compass-referenced)'
                                  : 'relative to wherever the device started';
  }

  App.register('tiltPanel', {
    enter: function () {
      a = document.getElementById('alphaReadout');
      b = document.getElementById('betaReadout');
      g = document.getElementById('gammaReadout');
      note = document.getElementById('tiltNote');
      if (!listening) {
        if (!window.DeviceOrientationEvent) {
          note.textContent = 'This browser has no DeviceOrientationEvent.';
          return;
        }
        window.addEventListener('deviceorientation', onOrientation);
        listening = true;
      }
    },
    exit: function () {
      if (listening) {
        window.removeEventListener('deviceorientation', onOrientation);
        listening = false;
      }
    }
  });
})();


/* ----------------------------------------------------------------------------
 *  EXAMPLE 2 — MediaCapture, unadorned
 *  Show the camera; copy a frame onto a canvas when asked. Also all there is.
 * --------------------------------------------------------------------------*/
(function () {
  var video, canvas, photo, button, status, wired = false;

  function takePicture() {
    if (!video.videoWidth) return;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    photo.setAttribute('src', canvas.toDataURL('image/png'));
    photo.classList.add('has-photo');
  }

  App.register('cameraPanel', {
    enter: function () {
      video = document.getElementById('video');
      canvas = document.getElementById('canvas');
      photo = document.getElementById('photo');
      button = document.getElementById('startbutton');
      status = document.getElementById('cameraStatus');

      if (!wired) {
        wired = true;
        button.addEventListener('click', function (e) {
          e.preventDefault();
          takePicture();
        });
      }
      status.textContent = 'Requesting the camera…';
      AR.startCamera(video).then(function () {
        status.textContent = 'A live video element and a canvas. That is the whole API.';
      }).catch(function (err) {
        status.textContent = 'Camera refused: ' + err.name +
          ' — this page must be served over https:// or from localhost.';
      });
    },
    exit: function () { AR.stopCamera(video); }
  });
})();


/* --------------------------------------------------------------------------
 *  The three that use the same two APIs for something worth showing off.
 * ------------------------------------------------------------------------*/
App.register('magicPanel', MagicWindow);
App.register('shooterPanel', Shooter);
App.register('psPanel', PhotoSphere);

document.addEventListener('DOMContentLoaded', App.init);
