# NeNe

A 100-second short film about NeNe Leakes, based on her 2009 memoir
*Never Make the Same Mistake Twice: Lessons on Love and Life Learned the Hard Way*
(Touchstone, written with Denene Millner).

It is an unofficial tribute. It uses no photographs, footage, or text from the book;
the subtitles are short paraphrases of facts reported about the memoir.

The people on screen are invented, doll-style figures built from simple 3D shapes: NeNe as a
girl, as a young mother and as a star, plus her aunt, her baby son, Gregg, and a few extras.
They are stylised stand-ins, not likenesses.

- `nene.mp4`: the finished film, 1920x1080 (2.39:1 picture inside widescreen bars), 30 fps, with score.
- `film/nene.blood`: the film, written in Blood for
  [Bloodshot](https://github.com/anomalyco/bloodshot). It owns the timing, the title, chapter
  slates, subtitles, credits, the cuts and the synthesised score.
- `three/`: the Three.js sets, figures, lighting and camera work that render the picture.

## Structure

The film runs on a 96 BPM grid. Each scene is four bars (ten seconds) and has three shots:
a wide shot with the chapter slate, a medium shot, and a close-up, each with one subtitle.

| Time | Scene | Wide | Medium | Close-up |
|---|---|---|---|---|
| 0:00 | Title | A diamond turns; "NENE" | | |
| 0:05 | Queens, 1967 | A girl alone on a rooftop | She reaches for the city | She turns and smiles |
| 0:15 | Sent south | Aunt and girl walk to the house | From behind, toward the porch | The girl looks up at her aunt |
| 0:25 | Single mother | Studying at a desk, baby in the crib | She rocks her son | Her face over the baby |
| 0:35 | She got out | A dark room, a line of light | She walks as the door opens | Her face, stepping into the light |
| 0:45 | Silk | The stage from the audience | She dances | Her face under the spotlight |
| 0:55 | Gregg, 1997 | Bride and groom meet under an arch | They join hands | Two rings interlock |
| 1:05 | Housewife, 2008 | She walks the red carpet | She waves beside a Georgia peach | Her face in the flashes |
| 1:15 | The memoir, 2009 | A book signing | She holds up the book | The cover opens |
| 1:25 | Finale | The girl, the young woman and the star walk forward together | | |
| 1:30 | Credits | | | |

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
