import type { ThemeId } from "../../shared/types";
import type { VSCodeTheme } from "./codemirror";
import overload from "./overload.json";
import abyss from "./overload-abyss.json";
import alt from "./overload-alt.json";
import amethyst from "./overload-amethyst.json";
import ash from "./overload-ash.json";
import blush from "./overload-blush.json";
import canopy from "./overload-canopy.json";
import ember from "./overload-ember.json";
import fuchsia from "./overload-fuchsia.json";
import garnet from "./overload-garnet.json";
import geist from "./overload-geist.json";
import gemini from "./overload-gemini.json";
import graphite from "./overload-graphite.json";
import jade from "./overload-jade.json";
import moss from "./overload-moss.json";
import nebula from "./overload-nebula.json";
import nemesis from "./overload-nemesis.json";
import ocean from "./overload-ocean.json";
import oxide from "./overload-oxide.json";
import pink from "./overload-pink.json";
import primer from "./overload-primer.json";
import solar from "./overload-solar.json";
import verdigris from "./overload-verdigris.json";
import vibrancy from "./overload-vibrancy.json";
import violet from "./overload-violet.json";

// The overload VS Code themes (MIT, see LICENSE.txt), JSON as-is.
const sources: Record<ThemeId, object> = {
  overload,
  "overload-abyss": abyss,
  "overload-alt": alt,
  "overload-amethyst": amethyst,
  "overload-ash": ash,
  "overload-blush": blush,
  "overload-canopy": canopy,
  "overload-ember": ember,
  "overload-fuchsia": fuchsia,
  "overload-garnet": garnet,
  "overload-geist": geist,
  "overload-gemini": gemini,
  "overload-graphite": graphite,
  "overload-jade": jade,
  "overload-moss": moss,
  "overload-nebula": nebula,
  "overload-nemesis": nemesis,
  "overload-ocean": ocean,
  "overload-oxide": oxide,
  "overload-pink": pink,
  "overload-primer": primer,
  "overload-solar": solar,
  "overload-verdigris": verdigris,
  "overload-vibrancy": vibrancy,
  "overload-violet": violet,
};

/** Each theme by its settings id. */
export const THEMES = sources as Record<ThemeId, VSCodeTheme>;
