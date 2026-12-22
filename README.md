# ar-nodes

A [nonoha engine](https://github.com/viestyle-dev/nonoha-engine) plugin with
no nodes: browser parts that put a three.js `root` (a `THREE.Group`) where a
reference in the real world is, so that what is drawn under the root stands
in the room.

- **Image tracking** with [MindAR](https://github.com/hiukim/mind-ar-js)
  1.2.5 (bundled, MIT): a phone's camera finds a printed picture.
- **WebXR two points**: on a headset, the visitor points at two corners of
  the reference.
- **Keepers** that hold the World between sightings, including sensor fusion
  with the device's motion sensors (`fused`, `kf`).
- **Recordings** of what was observed and sensed, for measuring.
- **Gauge**: an on-screen outline, ruler, distance and floor grid to check
  the reference's values with a real ruler.

The parts do not import three.js, the engine, or any other plugin: the page
hands them `THREE`, the `root`, and the references (`space`).

## Install

Add the plugin to a workspace with nonoha Hub (or the `nonoha` CLI) and
start the workspace. The engine serves the parts at:

```
/plugins/ar_nodes/static/<file>.js
```

The Python package registers no nodes; its empty `register_nodes` is what
makes the engine load the plugin and serve `static/`.

## Files

| File | Main exports |
| --- | --- |
| `origin.js` | `Origin`, `registerFinder`, `finderNames`, `fixedKeeper`, `observedKeeper`, `worldOf`, `put` |
| `origin-space.js` | `PLACEMENTS`, `spaceRefs`, `worldFromReference`, `toWorld`, `fromWorld`, `refCorners` |
| `origin-math.js` | `referenceFromTwoPoints`, `originFromTwoPoints`, `anchorPose` |
| `origin-image.js` | `imageFinder`, `offerCamera`, `IMAGE_FINDER`, `MINDAR`, `IMAGE_TEXT` |
| `origin-image-math.js` | `referenceFromTarget`, `fixMindarFov`, `cameraFovDeg` |
| `origin-xr.js` | `offerAr`, `xrTwoPointFinder`, `spaceKeeper`, `XR_TEXT` |
| `origin-fuse.js` | `fusedKeeper`, `offerFuse`, `FUSE_DEFAULTS` |
| `origin-kf.js` | `kfKeeper`, `offerKf`, `KF_DEFAULTS` |
| `motion.js` | `motionSource`, `sampleClock` |
| `record.js` | `recorder`, `offerRecord`, `RECORD_FORMAT`, `RECORD_VERSION` |
| `gauge.js` | `offerGauge`, `gaugeView`, `gaugeRuler`, `gaugeGrid`, `gaugeDistance`, `judgePlacement`, `GAUGE_DEFAULTS`, `GAUGE_TEXT` |
| `outline.js` | `barMesh`, `refOutline` |
| `vendor/mind-ar-1.2.5/` | MindAR, loaded by `origin-image.js` when the camera starts |

## Example without a game engine

A page of its own: three.js from the page, the parts from the plugin, a cube
on the reference. Open it on a phone over HTTPS (the camera needs a secure
context) and tap the camera button.

```html
<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<script type="importmap">
  { "imports": { "three": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js" } }
</script>
<div id="view" style="position:fixed; inset:0"></div>
<div id="top" style="position:fixed; top:0; left:0; right:0"></div>
<script type="module">
  import * as THREE from 'three';
  import { Origin, registerFinder } from '/plugins/ar_nodes/static/origin.js';
  import { offerCamera } from '/plugins/ar_nodes/static/origin-image.js';

  // The references (see "The space"): one printed picture, 18 cm wide, on the floor.
  const space = {
    version: 2,
    refs: [{
      id: 'marker', width_m: 0.18, height_m: 0.18, aspect: 1, placement: 'floor',
      in_world: { position: [0, 0, 0], yaw_deg: 0 }, world_scale: 1,
      image: { data: './marker/targets.mind', target: 0 },
    }],
  };

  const view = document.getElementById('view');
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setSize(innerWidth, innerHeight);
  view.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.01, 100);

  const root = new THREE.Group();            // the World: the parts move it
  scene.add(root);
  const cube = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshNormalMaterial());
  cube.position.y = 0.05;
  root.add(cube);

  const origin = new Origin(root);
  offerCamera({ renderer, camera, root, origin, registerFinder, view,
    mount: document.getElementById('top'), space: () => space });

  renderer.setAnimationLoop(() => {
    origin.update();                         // every frame: the finder looks, the keeper moves the root
    renderer.render(scene, camera);
  });
</script>
```

The tracking data (`targets.mind`) is made from your picture with MindAR's
compiler and served by your workspace next to the page.

## With the game engine's SceneView

The game engine draws under a root it is given; ar-nodes moves the same
root. The page makes one `THREE.Group` and hands it to both. The two do not
know each other.

```js
import * as THREE from 'three';
// SceneView: from the game engine (its README names the file to import)
import { Origin, registerFinder } from '/plugins/ar_nodes/static/origin.js';
import { offerCamera } from '/plugins/ar_nodes/static/origin-image.js';

const root = new THREE.Group();
const origin = new Origin(root);              // ar-nodes puts the root on the reference
const view = new SceneView(THREE, { root });  // the game engine draws the game under it

offerCamera({ renderer, camera, root, origin, registerFinder, view: element,
  mount, space: () => space });

// in the page's frame loop, before drawing: origin.update(); then the game engine's frame and the render
```

Where `space` comes from (a file, the engine's state, a fixed value) is the
page's choice; the parts only read it through the function they are given.

## The space

`space` is the references the World is put from (version 2):

```js
{
  version: 2,
  camera_vfov_deg: 50,          // optional: this kind of device's vertical field of view
  refs: [{
    id: 'marker',               // optional
    width_m: 0.18,              // the rectangle's width in metres (> 0)
    height_m: 0.18,             // optional: its height (else width_m / aspect)
    aspect: 1,                  // optional: width / height
    placement: 'floor',         // 'floor' | 'wall' | 'ceiling'
    in_world: {
      position: [0, 0, 0],      // where the reference's point is, in World units
      yaw_deg: 0,               // the reference's level right, turned about +Y from World +X
    },
    world_scale: 1,             // metres of the real world in one World unit (> 0)
    image: { data: './targets.mind', target: 0 },  // for image tracking: the data and the picture's number in it
  }],
}
```

A row without the required keys is not used. `spaceRefs(space)` gives the
usable rows.

### Coordinates

- A reference is a rectangle in the real world. Its point is the middle of
  its bottom edge; its right is the direction of the bottom edge from left
  to right (the picture read the right way up).
- World axes: Y is up against gravity, X is the reference's right made
  level, Z = X × Y (right-handed). They do not depend on how the reference
  is placed.
- The reference's point is at `in_world.position`, and its level right is
  World +X turned about +Y by `in_world.yaw_deg` (anticlockwise seen from
  above).
- One World unit is `world_scale` metres.
- Which way is up: from gravity where the device knows it; else from the
  row's `placement`.

## Words

The parts have no sentences of their own. Each part names its keys
(`IMAGE_TEXT`, `XR_TEXT`, `RECORD_TEXT`, `GAUGE_TEXT`); the page hands its
table as `text` (key → sentence). A key without a sentence is shown as the
key itself.

## Camera size

When the page names nothing, the image finder asks the camera for
`CAMERA_ASK` (1280 × 720, 30 fps) facing the environment, and falls back to
`CAMERA_PLAIN` when that is refused. The page can pass `capture`.

## Recordings

`offerRecord` puts one button on the page; a recording is saved as
`ar-record-<time>.json`:

```js
{ format: 'ar-record', version: 3,
  time: { base: 'performance.now', unit: 'ms', origin_ms, started, stopped },
  axes: { ... }, columns: { kind: [names] }, rows: [[t, kind, ...values]],
  counts: { kind: n }, meta: { ... } }
```

Rows are arrays; `columns` (`RECORD_COLUMNS`) names their places. Not
recording, nothing is kept and the sensors are not listened to.

## Gauge

`offerGauge` draws over the World, and never moves it:

| Drawing | What it checks |
| --- | --- |
| outline | the tracking and the row's `aspect` / `height_m` |
| ruler (`ruler_m`, real metres) | `width_m`: hold a real ruler beside it |
| distance to the reference's point | `width_m`: compare with a tape measure |
| placement warning | the row's `placement`, from gravity |
| floor grid (World Y = 0) | `in_world.position[1]` |

## Development

```sh
npm install && npm test   # the browser parts (Node.js 22+; three.js is a dev dependency only)
uv run pytest             # the Python package
```

## License

Apache-2.0 (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). The bundled
MindAR 1.2.5 is MIT (`ar_nodes/static/vendor/mind-ar-1.2.5/LICENSE`).
