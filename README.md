# Web API examples — from raw data to augmented reality

Examples of using two ordinary Web APIs:

1. **Device Orientation API** — the device's tilt
2. **MediaCapture (`getUserMedia`)** — the device's camera

The first two demos read those APIs and print what they say. The other three do
something with the answer. That gap is the entire point of the repository.

## Running it

Both APIs need a **secure context**, so `file://` will not work:

```bash
python3 -m http.server 8000
```

then open `http://localhost:8000` — or put it on any `https://` host and open it
**on a phone**. On a laptop everything still runs, and you can drag with the
mouse to pretend you are turning the device.

On iOS you will be asked for permission to use motion sensors. That request has
to come from inside a tap, which is why it happens as you enter a demo rather
than on page load.

## What's here

| | |
|---|---|
| **Tilt readout** | Three numbers, sixty times a second. This is genuinely everything the orientation API gives you. |
| **Camera & snapshot** | A `<video>` and a `<canvas>`. This is genuinely everything the capture API gives you. |
| **Magic Window** | A floor grid, a compass, and floating objects that stay bolted to the real room while you turn around. Tap to pin a marker onto a real thing, spin on the spot, and it is still there when you come back. |
| **Spatial Invaders** | Targets scattered around you in a full sphere. You aim by turning your body. The room is the level. |
| **Photo Sphere** | Sweep the phone around; every camera frame is filed by the direction it came from, building one panorama you can then look around inside with the camera switched off. |

No WebXR, no WebGL, no WASM, no libraries, no image recognition. Every pixel is
positioned by arithmetic in [`js/ar-core.js`](js/ar-core.js), which is about 200
lines of commented sines and cosines.

## The idea, for when someone asks "why would I want this?"

A camera frame on its own is a flat rectangle of pixels. The orientation sensor
on its own is three numbers. Put them together and something changes character:

> Once you know **which way the camera was pointing**, every pixel in the frame
> stops being "pixel (120, 84)" and becomes "the light arriving from bearing
> 47.2°, 11.6° above the horizon".

Pixels with real-world addresses can be filed, searched, drawn on, and put back.
That single move is what turns a camera into Street View, a compass into Pokémon
Go, and a phone into a telescope that labels the stars.

The maths runs in both directions, and each demo uses one of them:

- **World → screen** (Magic Window, Spatial Invaders): I know where a thing *is*;
  where do I *draw* it? Rotate the direction into the phone's frame, divide by
  depth. That one division is the whole illusion of perspective.
- **Screen → world** (dropping a pin): the user tapped *there*; what were they
  pointing at? Run the same matrix backwards.
- **Both at once** (Photo Sphere): for every slot in the panorama, work out which
  camera pixel saw it, and copy the colour across.

## The one idea in the code

`DeviceOrientationEvent` hands you `alpha`, `beta` and `gamma`. The spec says to
apply them as three rotations in a specific order, which multiply into a single
matrix:

```
R = Rz(alpha) · Rx(beta) · Ry(gamma)
```

`R` converts **device** coordinates (x = right edge of the screen, y = top edge,
z = out through the glass) into **world** coordinates (x = East, y = North,
z = Up). The rear camera looks down the device's `−z` axis.

Everything else follows from that. To draw a world point, multiply by `Rᵀ` to get
it into the phone's frame, then divide `x` and `y` by depth. To go the other way,
build a ray from the pixel and multiply by `R`. `Rᵀ` is the inverse because `R`
is a rotation — undoing it costs nothing but reading the numbers in a different
order.

Three details that are easy to get wrong and very visible when you do:

- **Screen rotation.** The angles are relative to the phone's *natural*
  orientation, so when the UI flips to landscape the maths has to rotate to match
  (`screen.orientation.angle`).
- **Field of view.** The overlay only sits still against the real world if its
  focal length matches the camera's. Browsers won't tell you the lens angle, so
  the Magic Window has a slider — slide it until the floor grid stops sliding
  against the actual floor.
- **Smoothing.** Raw sensor data jitters. Averaging the *angles* breaks down when
  you hold the phone upright to look at something — exactly when you need it —
  so `ar-core.js` averages the *matrix* and straightens it afterwards.

## What this deliberately cannot do

It knows which way you are **facing**, not where you **are**. Turn on the spot and
the illusion holds; take two steps sideways and the objects follow you, because
nothing here can see that you moved. That is the honest boundary between "3
degrees of freedom" and real AR, and it is where WebXR, SLAM and the heavyweight
libraries earn their keep — they add *position* by tracking features in the video
itself.

Worth noticing: everything in section 2 of the menu sits entirely on the cheap
side of that line.

## Things to try

- Slide the lens control until the floor grid stops drifting against the real
  floor. Ask what you just measured.
- Pin a marker to something across the room, then walk towards it. Why does it
  run away? What extra information would fix it?
- Change `EYE` in the Magic Window and watch the floor grid climb your shins.
- In Photo Sphere, sweep the same wall twice and watch the seam blend — then find
  the blend factor in `captureFrame` and turn it off.
- Point Photo Sphere at the ceiling. Ask why the panorama smears near the poles,
  and why world maps have the same problem with Greenland.
- Give the game targets a `dist` that changes over time, so they charge you.
