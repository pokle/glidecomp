/**
 * A task's route on the pre-rendered map (components/TerrainMap.tsx): its
 * cylinders, and the shortest way through them, light round dark so that it
 * reads on any ground. `routeNames` are its turnpoints, to be placed first.
 */
import { calculateOptimizedTaskLine, type XCTask } from "@glidecomp/engine";
import { linePath, project, type GroundFrame } from "../../comp-map/layout";

export function RouteLines({ frame, route }: { frame: GroundFrame; route: XCTask }) {
  const path =
    route.turnpoints.length > 1
      ? linePath(frame, calculateOptimizedTaskLine(route).map((p) => [p.lat, p.lon] as const))
      : "";
  return (
    <>
      {route.turnpoints.map((tp, i) => {
        const at = project(frame, tp.waypoint.lat, tp.waypoint.lon);
        return (
          <circle
            key={i}
            cx={at.x}
            cy={at.y}
            r={tp.radius / frame.metresPerUnit}
            stroke="var(--map-ink)"
            strokeWidth={1.25}
            strokeOpacity={0.7}
            fill="var(--map-ink)"
            fillOpacity={0.05}
          />
        );
      })}
      {path ? (
        <>
          <path d={path} stroke="var(--map-halo)" strokeWidth={5} />
          <path d={path} stroke="var(--map-ink)" strokeWidth={2} />
        </>
      ) : null}
      {route.turnpoints.map((tp, i) => {
        const at = project(frame, tp.waypoint.lat, tp.waypoint.lon);
        return <path key={i} d={`M${at.x} ${at.y}h0`} stroke="var(--map-ink)" strokeWidth={5} />;
      })}
    </>
  );
}

/** Each place on the route once, however often it is flown round. */
export function routeNames(frame: GroundFrame, route: XCTask): Array<{ name: string; x: number; y: number }> {
  const seen = new Set<string>();
  return route.turnpoints.flatMap(({ waypoint }) => {
    if (seen.has(waypoint.name)) return [];
    seen.add(waypoint.name);
    return [{ name: waypoint.name, ...project(frame, waypoint.lat, waypoint.lon) }];
  });
}
