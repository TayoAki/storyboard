/* Only for making a video file: see "film" in package.json. The app itself plays the scenes live (ScenePlayer). */
import { Composition, registerRoot } from "remotion";
import "../../app/globals.css";
import "./film.css";
import { Film, FILM } from "./Film";
import { SCENE } from "./parts";
import { SCENES, type SceneName } from "./scenes";

registerRoot(() => (
  <>
    <Composition id="film" component={Film} durationInFrames={FILM.frames} width={FILM.width} height={FILM.height} fps={FILM.fps} />
    {(Object.keys(SCENES) as SceneName[]).map((name) => <Composition key={name} id={name} component={SCENES[name].component} durationInFrames={SCENES[name].frames} {...SCENE} />)}
  </>
));
