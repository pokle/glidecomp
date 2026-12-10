/**
 * The two parts the stored task-analysis report is served in.
 *
 * One stored report, two routes. The thermal shapes were three quarters of the
 * report (367 KB of 483 KB on a 32-pilot task), and only the Thermals section,
 * the thermal map and the 3D replay draw them. So:
 *
 * - `GET …/task/:t/analysis` serves {@link mainReport}: everything but the
 *   shapes, and without `totals` and `pilot_key_by_track_file`, which only
 *   the server's `aggregateComp` reads (it reads the stored blob, not this).
 * - `GET …/task/:t/analysis/thermals` serves {@link thermalsReport}: each
 *   class's shapes and how many pilots the class has (the replay draws the
 *   largest class).
 *
 * The stored blob is unchanged. Both slices are cut from it at read time,
 * after the route has parsed it anyway.
 *
 * `thermals.shapes` stays in the main report as an EMPTY array, with
 * `shapeCount` beside it saying how many the thermals route holds. The
 * Workers deploy before Pages, and the client that is live in between reads
 * `thermals.shapes.length` without a guard; an empty array makes it show "no
 * thermals" for those minutes rather than throw on every analysis page.
 * A current client reads `shapeCount` to know the shapes are served apart.
 */
import type { FieldThermalsSummary, TaskAnalysisReport } from "@glidecomp/engine";
import type { StoredTaskAnalysis } from "./task-analysis-store";

/** `report.thermals` as the main route serves it. */
export type ThermalsWithoutShapes = Omit<FieldThermalsSummary, "shapes"> & {
  /** Always empty here: the shapes are on the thermals route. */
  shapes: [];
  /** How many shapes the thermals route serves for this class. */
  shapeCount: number;
};

export interface MainReportClass {
  pilot_class: string;
  report: Omit<TaskAnalysisReport, "thermals"> & { thermals?: ThermalsWithoutShapes };
  excluded: StoredTaskAnalysis["classes"][number]["excluded"];
}

export interface MainReport extends Omit<StoredTaskAnalysis, "classes"> {
  classes: MainReportClass[];
}

/** The report without its thermal shapes and without the server-only fields. */
export function mainReport(body: StoredTaskAnalysis): MainReport {
  return {
    ...body,
    classes: body.classes.map((cls) => {
      const { thermals, ...report } = cls.report;
      return {
        pilot_class: cls.pilot_class,
        report: thermals
          ? {
              ...report,
              thermals: {
                ...thermals,
                shapes: [],
                shapeCount: thermals.shapes.length,
              },
            }
          : report,
        excluded: cls.excluded,
      };
    }),
  };
}

export interface ThermalsReportClass {
  pilot_class: string;
  /** Pilots the class's report ranks. The 3D replay draws the largest class. */
  pilot_count: number;
  /** Null on a report stored before analysis v20, which has none. */
  thermals: FieldThermalsSummary | null;
}

export interface ThermalsReport {
  task_id: string;
  comp_id: string;
  computed_at: string;
  classes: ThermalsReportClass[];
}

/** Each class's thermal shapes, and nothing else of the report. */
export function thermalsReport(body: StoredTaskAnalysis): ThermalsReport {
  return {
    task_id: body.task_id,
    comp_id: body.comp_id,
    computed_at: body.computed_at,
    classes: body.classes.map((cls) => ({
      pilot_class: cls.pilot_class,
      pilot_count: cls.report.pilots.length,
      thermals: cls.report.thermals ?? null,
    })),
  };
}
