# Saki — a desktop pet

Saki is a 3D shiba inu / corgi mix who lives in your browser window: she walks, naps, sits, begs, rolls over,
chases toys, catches things you throw, eats and drinks from her bowls, and barks now and then.

**Play with her:** https://cytruxy.github.io/saki-desktop-pet/

- Pick her up and drag her around; let go and she tumbles (ragdoll).
- The bar at the top has tricks, toys (ball, rope, squeaky snake), food and water.
- Settings (the gear) change her size, sounds and more.

Opened inside the Claude desktop app, she can also live on top of all your windows across your monitors.

## Run it yourself

It's a static web page. Serve the folder with any web server, for example:

```
python -m http.server 8000
```

then open http://localhost:8000. (Opening `index.html` straight from disk won't work: browsers block the modules.)

## Credits

- Made with [three.js](https://threejs.org) (MIT), loaded from jsDelivr.
- Bark recordings: one clip from the [ESC-50 dataset](https://github.com/karolpiczak/ESC-50) (originally from Freesound.org),
  licensed CC BY-NC 3.0 — so this project as a whole is for non-commercial use.
- Saki's model, rig, fur and animations were made for this project.
