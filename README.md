# Print Bench

A Windows app for slicing, checking and sending prints to a Flashforge Adventurer 5M, using your own OrcaSlicer profiles.

- `Print Bench.exe`: the app. Open it to install or update.
- `latest.json`: what installed copies read to find a new version.
- `source/`: the code. `source/build.sh` builds the app, then `publish.py` writes `latest.json`.

Needs OrcaSlicer 2.3 or newer. Asking Claude for settings also needs Claude Code, signed in with your own plan.

The 3D preview uses [three.js](https://threejs.org), under the MIT license in `source/web/three-LICENSE.txt`.
