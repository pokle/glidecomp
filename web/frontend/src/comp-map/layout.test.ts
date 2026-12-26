import { describe, expect, test } from "vitest";
import { boundsOf } from "@glidecomp/base-map/frame";
import { fitMap, frameFor, isCloseView, linePath, mapStyle, pictureUrls, placeNames, placeStyle, project, type MapPictureInfo } from "./layout";

const WIDE = boundsOf([{ lat: -36.5, lon: 147.5 }, { lat: -36, lon: 148.3 }])!;
const NEAR = boundsOf([{ lat: -36.25, lon: 147.9 }, { lat: -36.2, lon: 147.95 }])!;
const AWAY = boundsOf([{ lat: -30, lon: 140 }, { lat: -30.1, lon: 140.1 }])!;
const map: MapPictureInfo = { picture: "0123456789abcdef", frame: frameFor(WIDE), towns: [] };

describe("fitMap", () => {
  test("shows part of the picture for a task on it", () => {
    const fit = fitMap(map, NEAR);
    expect(fit.picture).toBe(map);
    expect(fit.frame).toBe(map.frame);
    expect(isCloseView(fit)).toBe(true);
    expect(isCloseView(fitMap(map, WIDE))).toBe(false);
  });

  test("draws on plain ground where there is no picture", () => {
    for (const fit of [fitMap(null, NEAR), fitMap(undefined, NEAR), fitMap(map, AWAY)]) {
      expect(fit.picture).toBeNull();
      expect(fit.view.width).toBeGreaterThan(0);
      expect(fit.view.height).toBeGreaterThan(0);
    }
  });

  test("a single place still has some ground round it", () => {
    const fit = fitMap(null, boundsOf([{ lat: -36, lon: 148 }])!);
    expect(Number(mapStyle(fit, 10)["--m-w"])).toBeGreaterThan(0);
    expect(Number(mapStyle(fit, 10)["--m-h"])).toBeGreaterThan(0);
  });
});

test("a hidden competition's key goes with its picture", () => {
  expect(pictureUrls("abcd~k3y", "0123")).toEqual({
    small: "/api/comp/abcd~k3y/map/0123-small.webp",
    large: "/api/comp/abcd~k3y/map/0123-large.webp",
  });
});

test("linePath drops repeats and makes a dot of one place", () => {
  const frame = map.frame;
  expect(linePath(frame, [])).toBe("");
  expect(linePath(frame, [[-36.2, 148], [-36.2, 148]])).toMatch(/^M[\d. ]+h0$/);
  expect(linePath(frame, [[-36.2, 148], [-36.2, 148], [-36.3, 148]]).match(/L/g)).toHaveLength(1);
});

test("placeStyle is a share of the ground", () => {
  const { width, height } = map.frame;
  expect(placeStyle(map.frame, { x: width / 2, y: height / 4 })).toEqual({ left: "50%", top: "25%" });
});

describe("placeNames", () => {
  const fit = fitMap(map, WIDE);
  const at = (lat: number, lon: number, name: string) => ({ name, ...project(fit.frame, lat, lon) });

  test("leaves a name out rather than print it over another", () => {
    const crowd = Array.from({ length: 9 }, (_, i) => at(-36.25, 147.9 + i / 1000, `PLACE ${i}`));
    const placed = placeNames(fit, crowd);
    expect(placed.length).toBeGreaterThan(0);
    expect(placed.length).toBeLessThan(9);
    expect(placed[0].text).toBe("PLACE 0");
  });

  test("a later set gives way to an earlier one, and to the places avoided", () => {
    const taken: [] = [];
    expect(placeNames(fit, [at(-36.25, 147.9, "ELLIOT")], { taken })).toHaveLength(1);
    const second = placeNames(fit, [at(-36.25, 147.9, "Elliot")], { taken });
    for (const n of second) expect(n.transform).not.toBe("translate(8px, -50%)");
    const wall = Array.from({ length: 1600 }, (_, i) => ({
      x: (fit.frame.width * (i % 40)) / 40,
      y: (fit.frame.height * Math.floor(i / 40)) / 40,
    }));
    expect(placeNames(fit, [at(-36.25, 147.9, "Elliot")], { avoid: wall })).toHaveLength(0);
  });

  test("no name for a place off the map, and no more than asked", () => {
    expect(placeNames(fit, [at(-30, 140, "Far")])).toHaveLength(0);
    expect(placeNames(fit, [at(-36.1, 147.8, "A"), at(-36.4, 148.1, "B")], { max: 1 })).toHaveLength(1);
  });
});
