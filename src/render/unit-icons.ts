import type { UnitKind } from "../game/units.ts";

/**
 * Unit silhouettes as SVG path data in a 24×24 box, filled (not stroked). The same
 * strings feed `Path2D` on the map and inline SVG in the shop, so a tank looks the
 * same wherever it appears. Vehicles face right (+x) so the map can turn them to
 * their heading.
 */
export const UNIT_ICON_PATHS: Record<UnitKind, string> = {
  // A soldier with a rifle over the shoulder.
  infantry:
    "M11 3.4a2.9 2.9 0 1 1 0 5.8a2.9 2.9 0 1 1 0-5.8Z" +
    "M6 21L6.9 13C7.1 11.3 8.4 10.1 10 10.1H12C13.6 10.1 14.9 11.3 15.1 13L16 21H12.4L11 16.2L9.6 21Z" +
    "M16.6 7.6L18 7.4L19.6 19.4L18.2 19.6Z",
  // Side view: tracks, hull, turret and a long barrel.
  tank:
    "M3.5 15.5H19.5L17.8 19.6H5.2Z" +
    "M2.5 12.2H20V15.5H2.5Z" +
    "M6.5 8.4H13.6L15 12.2H5.8Z" +
    "M14 9.4H22V11H14Z",
  // A destroyer: pointed bow on the right, bridge, gun and mast.
  ship:
    "M1.5 13.8H22.5L18.6 19.2H4.4Z" +
    "M6.5 10.2H15V13.8H6.5Z" +
    "M8.5 6.8H12.5V10.2H8.5Z" +
    "M15 11.2H20V12.6H15Z" +
    "M10 3H11.2V6.8H10Z",
  // Top view, nose right: swept wings and a twin tail.
  jet: "M22.5 12L18 10.7L14 10.5L9.5 3.8H7.1L9.3 10.4H5.4L3.5 7.4H2.1L3.2 12L2.1 16.6H3.5L5.4 13.6H9.3L7.1 20.2H9.5L14 13.5L18 13.3Z",
};

const SVG_NS = "http://www.w3.org/2000/svg";

/** An inline SVG of a unit for buttons and labels; it takes `currentColor`. */
export function unitIconSvg(kind: UnitKind, className = "unit-icon"): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", UNIT_ICON_PATHS[kind]);
  svg.append(path);
  return svg;
}

let paths: Record<UnitKind, Path2D> | null = null;

/** Canvas paths for each unit, built once. */
export function unitPath(kind: UnitKind): Path2D {
  paths ??= {
    infantry: new Path2D(UNIT_ICON_PATHS.infantry),
    tank: new Path2D(UNIT_ICON_PATHS.tank),
    ship: new Path2D(UNIT_ICON_PATHS.ship),
    jet: new Path2D(UNIT_ICON_PATHS.jet),
  };
  return paths[kind];
}
