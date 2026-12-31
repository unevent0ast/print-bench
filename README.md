<img src="source/web/wordmark.svg" alt="workbench" width="420">

# workbench

A Windows app for designing, slicing, printing and tracking parts on a Flashforge Adventurer 5M, using your own OrcaSlicer profiles.

- `Print Bench.exe`: the app. Open it to install or update. It keeps its first name so that older copies can still update.
- `latest.json`: what installed copies read to find a new version.
- `source/`: the code. `source/build.sh` builds the app, then `publish.py` writes `latest.json`.

Needs OrcaSlicer 2.3 or newer. Asking Claude for settings also needs Claude Code, signed in with your own plan.

## How it's put together

- The app is a small Go program that serves its own window on this computer only, at an address and key that change each time it starts.
- `source/profiles.go`, `slice.go` and `gcode.go` read OrcaSlicer's profiles, slice in the background and check the result.
- `source/printer.go` and `work.go` talk to the printer over the local network and follow prints, spools and the queue.
- `source/web/timeline.js` and `printer3d.js` draw the 3D printer and keep it in step with the real one.
- `source/design.go` asks Claude for designs. A design is plain data in a small shape language, built in the page by `source/web/shapes.js`, so nothing Claude writes is run as code.

## Other people's work in it

- [three.js](https://threejs.org), MIT license: `source/web/three-LICENSE.txt`
- [Manifold](https://github.com/elalish/manifold), Apache 2.0 license: `source/web/manifold-LICENSE.txt`
- Helvetiker letters by MAGENTA Ltd: `source/web/letters-LICENSE.txt`
