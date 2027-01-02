import { bestDaylightWindow } from "@glidecomp/engine";
import type { TaskWeather, WeatherHour } from "./types";

const HOUR_MS = 3_600_000;

/**
 * The hours of a task's weather that fall in the flying day's daylight.
 *
 * Nobody flies a competition at night, but an answer can hold night hours: a
 * deadline near sunset is padded by an hour, and an answer stored before
 * January 2027 for a task with no times covers a whole UTC day, which for an
 * Australian comp runs through local midnight into the next dawn. That is dead
 * space on a chart about flying weather, and it drags an average of the wind
 * towards the night's. `bestDaylightWindow` picks the ONE
 * sunrise-to-sunset span the answer mostly covers; in polar day or night there
 * is none, and every hour stands.
 *
 * One function, so the task page's charts and the one wind printed beside its
 * route (comp/task-wind.ts) describe the same hours.
 */
export function daylightHours(weather: TaskWeather): WeatherHour[] {
  const { lat, lon, fromMs, toMs } = weather.resolved;
  const win = bestDaylightWindow(lat, lon, fromMs, toMs);
  if (!win) return weather.hours;
  return weather.hours.filter((h) => {
    const t = new Date(h.t).getTime();
    return Number.isFinite(t) && t + HOUR_MS > win.sunriseMs && t < win.sunsetMs;
  });
}
