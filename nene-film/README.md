# NeNe

A 50-second typographic film about NeNe Leakes, based on her 2009 memoir
*Never Make the Same Mistake Twice: Lessons on Love and Life Learned the Hard Way*
(Touchstone, written with Denene Millner).

It is an unofficial tribute. It uses no photographs, footage, or text from the book;
the on-screen lines are short paraphrases of facts reported about the memoir.

The people on screen are invented, doll-style figures built from simple 3D shapes: NeNe as a
girl, as a young mother and as a star, plus her aunt, her baby son and Gregg. They are stylised
stand-ins, not likenesses.

- `nene.mp4`: the finished film, 1920x1080, 30 fps, with soundtrack.
- `film/nene.blood`: the film itself, written in Blood for
  [Bloodshot](https://github.com/anomalyco/bloodshot). It owns the timing, the type,
  the cuts and the synthesised soundtrack.
- `three/`: the Three.js scenes that render the 3D background plate
  (diamond, skyline, house, books, doorway, silk, rings, peach, book) and the figures in them.

## The ten sections

Each section is two bars at 96 BPM (five seconds).

| # | Headline | What it covers |
|---|---|---|
| 0 | NENE | Title |
| 1 | QUEENS | Born in Queens, New York, 1967 |
| 2 | SENT SOUTH | Raised by her aunt in Athens, Georgia |
| 3 | SINGLE MOTHER | Two years at Morris Brown College, then a son |
| 4 | SHE GOT OUT | A violent boyfriend |
| 5 | SILK | Dancing under the stage name "Silk" |
| 6 | GREGG | Meets Gregg Leakes; they marry in 1997 |
| 7 | HOUSEWIFE | The Real Housewives of Atlanta, 2008 |
| 8 | THE MEMOIR | The book, 2009 |
| 9 | NO APOLOGIES | The lesson, and the credit |

## Rebuild

1. Render the plates (needs Node, Playwright's Chromium and FFmpeg):

   ```bash
   cd three && npm install && node render.mjs frames
   ```

   ```bash
   ffmpeg -framerate 30 -i frames/%06d.jpg -c:v libx264 -crf 12 -pix_fmt yuv420p -g 15 plates.mp4
   ```

2. In a Bloodshot checkout (after `./scripts/bloodshot setup`), copy the film and the plate in,
   then render:

   ```bash
   cp film/nene.blood <bloodshot>/src/examples/flagship/nene.blood
   ```

   ```bash
   cp three/plates.mp4 <bloodshot>/target/nene_plates.mp4
   ```

   ```bash
   cd <bloodshot> && ./scripts/bloodshot render nene target/nene.mp4
   ```

## Sources for the facts

- Simon & Schuster's description of the memoir (family black sheep, single mother, a violent boyfriend).
- NBC Washington, 18 August 2009, on what the memoir says about dancing as "Silk" and meeting her husband.
- Wikipedia, "NeNe Leakes" (birth, Athens upbringing, Morris Brown College, 1997 marriage, the 2008 show).
