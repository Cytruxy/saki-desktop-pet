# Saki — a desktop pet

Saki is a 3D shiba inu / corgi mix who lives in your browser window: she walks, naps, sits, begs, rolls over,
chases toys, catches things you throw, eats and drinks from her bowls, and barks now and then.

**Play with her:** https://cytruxy.github.io/saki-desktop-pet/

- Pick her up and drag her around; let go and she tumbles (ragdoll).
- The bar has commands (sit, down, stay, heel, come, fetch, roll over, play dead and more), toys
  (ball, rope, squeaky snake), a bed, food and water. Drag the bowls where you want them.
- Left alone she breathes, yawns, naps, dreams and comes to see what you are doing.
- Settings (the gear) change her size, sounds and more.

Opened inside the Claude desktop app, she can also live on top of all your windows across your monitors:
she jumps on top of windows, crawls under them and hides behind them.

## Run it yourself

It's a static web page. Serve the folder with any web server, for example:

```
python -m http.server 8000
```

then open http://localhost:8000. (Opening `index.html` straight from disk won't work: browsers block the modules.)

## Credits

- Made with [three.js](https://threejs.org) (MIT), bundled in `js/vendor/` with its licence.
- Font: [Geist](https://vercel.com/font) (SIL Open Font License), bundled in `fonts/` with its licence.
- Bark recordings: clips from the [ESC-50 dataset](https://github.com/karolpiczak/ESC-50) (originally from Freesound.org),
  licensed CC BY-NC 3.0 — so this project as a whole is for non-commercial use.
- Saki's model, rig, fur and animations were made for this project.
