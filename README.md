# Web API examples

Examples of using two ordinary Web APIs:

1. **Device Orientation API** — the device's tilt
2. **MediaCapture (`getUserMedia`)** — the device's camera

Each example is a single self-contained HTML file you can open and read from top
to bottom. Nothing is shared between them, so you can take one away on its own.

| file | what it shows |
|---|---|
| [`orientation.html`](orientation.html) | The tilt sensor's three angles, unedited. Includes the permission dance some browsers require, which is the part that catches people out. |
| [`camera.html`](camera.html) | A live `<video>`, and one frame copied onto a `<canvas>`. |
| [`palette.html`](palette.html) | Point the camera at anything and pull out the colours it is mostly made of, as hex codes you can copy. |
| [`parallax.html`](parallax.html) | A layered card that gains depth as you tilt the phone. Falls back to the mouse on a desktop. |
| [`index.html`](index.html) | A page linking to the three. |

## Running it

Both APIs need a **secure context**, so `file://` will not work:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000` — or put it on any `https://` host and open it
on a phone.

## The point of the third one

The first two examples read an API and print the answer. That is worth seeing
once, but it invites the reasonable question *why would I want this?*

The palette grabber is the answer, and it only needs one idea:

> A camera frame is not a picture. It is an array of numbers you can ask
> questions of.

The question it asks is "what are the six colours this thing is mostly made of?"
Getting there involves two decisions worth talking about:

- **Counting exact colours is useless.** In a photograph almost every pixel is
  unique, so counting them tells you nothing. Rounding each channel down to 3
  bits drops 16.7 million possible colours into 512 buckets, and *that* is a
  question you can answer. Throwing away detail is what makes it work.
- **The obvious version returns six shades of beige.** One flat wall spreads
  across several neighbouring buckets, so the six most common buckets are often
  the same colour six times. The fix — only keep a colour if it is far enough
  from the ones already chosen — is four lines, and the failure is much more
  instructive than the fix.

The distance test uses plain RGB, which is a rough stand-in for "looks
different" to a human eye. Measuring it properly means converting to Lab, and
that is a good place to send anyone who wants to go further.

## The point of the fourth one

Parallax is the everyday fact that when you move, near things appear to shift
further than far things. Give each layer a depth, move it by an amount
proportional to that depth, and a flat card acquires an inside. The entire
effect is one number per layer:

```
offset = -tilt * depth * MAX_SHIFT
```

Negative depths sit behind the glass and positive ones in front, so they slide
opposite ways and the card reads as a box rather than a picture. Three details
do most of the work of making it feel finished rather than broken:

- **Nobody holds a phone at zero.** They hold it at fifty or seventy degrees,
  wherever is comfortable. So the first reading is stored as "centre" and
  everything after is a difference from it, otherwise the effect sits jammed
  against one extreme. Tapping the card sets a new centre.
- **Move things in the animation frame, not the event handler.** Sensor events
  arrive at their own irregular pace; the screen updates once a frame.
- **Ease towards the target instead of snapping to it.** One line, and it is the
  whole difference between a card that glides and a card that vibrates.

It also handles two different kinds of "no", which are worth separating: a
standing `prefers-reduced-motion` preference set in the operating system, which
we honour by starting still and offering an opt-in; and a browser permission,
which can only be requested from inside a tap.

## Things to try

- Point it at something nearly monochrome. Fewer than six swatches come back.
  Is that a bug or the correct answer?
- Lower `MIN_DIST` until the beiges reappear, and see how close it has to get to
  the 32-wide buckets before it breaks.
- Weight the count by saturation so a grey wall stops beating a small red sign.
- Sample only the middle of the frame, so it reads what you point at rather than
  what surrounds it.
- Sort the swatches by lightness instead of by how common they are, and see
  which ordering actually looks like a palette.
- Set `EASE` in the parallax card to 1 and see what the smoothing was doing.
- Give a layer a depth outside the -1 to 1 range and find where it stops
  reading as depth and starts reading as a glitch.
- Replace the drawn scene with your own artwork, one layer per image.

## History

Earlier commits contain a set of larger demos that emulated AR by combining the
orientation sensor with the camera. They are kept in the git history but are
deliberately not in the working tree: for real AR, reach for WebXR or a proper
AR toolkit instead.
