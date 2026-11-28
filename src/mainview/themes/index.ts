import type { VSCodeTheme } from "./codemirror";
import type { ThemeId } from "../../shared/types";
import overload from "./overload.json";
import abyss from "./overload-abyss.json";
import alt from "./overload-alt.json";
import blush from "./overload-blush.json";
import ember from "./overload-ember.json";
import fuchsia from "./overload-fuchsia.json";
import geist from "./overload-geist.json";
import graphite from "./overload-graphite.json";
import ocean from "./overload-ocean.json";
import pink from "./overload-pink.json";
import primer from "./overload-primer.json";
import solar from "./overload-solar.json";
import vibrancy from "./overload-vibrancy.json";
import violet from "./overload-violet.json";

// The overload VS Code themes (MIT, see LICENSE.txt), JSON as-is.
const sources: Record<ThemeId, object> = {
  overload,
  "overload-abyss": abyss,
  "overload-alt": alt,
  "overload-blush": blush,
  "overload-ember": ember,
  "overload-fuchsia": fuchsia,
  "overload-geist": geist,
  "overload-graphite": graphite,
  "overload-ocean": ocean,
  "overload-pink": pink,
  "overload-primer": primer,
  "overload-solar": solar,
  "overload-vibrancy": vibrancy,
  "overload-violet": violet,
};

/** Each theme by its settings id. */
export const THEMES = sources as Record<ThemeId, VSCodeTheme>;
