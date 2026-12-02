# Photo Zoom Studio

[Open Photo Zoom Studio](https://dipinchopra.github.io/photo-zoom-studio/).

To run locally, open a terminal in the directory containing `index.html` and run:

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Open <http://127.0.0.1:8765/>. Use the aspect ratio picker at the top left to change the canvas shape. Drag thumbnails to reorder on desktop. In Placement, tap a photo in the strip to edit the transition into it, then move or resize the inset. Use Crop to adjust an individual photo. Tap a tool icon or swipe up on the sheet handle to open the controls. Use the + tile to add photos and the × on a selected photo to remove it.

The app saves the current project and uploaded images in this browser's IndexedDB for the current origin. Export creates a silent, 30 fps H.264 MP4 through WebCodecs and the bundled Mediabunny 1.66.5 library. Export requires a browser with H.264 encoding at the selected resolution and a secure context such as HTTPS or localhost. The photos and renderer stay on the device.

The app uses static files and GitHub Pages publishes the `main` branch. Run `node renderer.test.mjs` to check the renderer.
