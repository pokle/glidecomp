import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { XCTSK_QR_MAX_BYTES } from '../src/waypoint-export';
import { encodeTaskQR } from '../src/xctsk-qr';
import { parseTimeOfDayUTC } from '../src/time-gates';
import { parseXCTask, type XCTask } from '../src/xctsk-parser';

const TASK: XCTask = {
  taskType: 'CLASSIC',
  version: 1,
  takeoff: { timeOpen: '01:00:00Z', timeClose: '04:00:00Z' },
  turnpoints: [
    { type: 'TAKEOFF', radius: 400, waypoint: { name: 'ELLIOT', description: 'Mt Elliot', lat: -36.18583, lon: 147.97667, altSmoothed: 935 } },
    { type: 'SSS', radius: 5000, waypoint: { name: 'ELLIOT', lat: -36.18583, lon: 147.97667, altSmoothed: 935 } },
    { radius: 400, waypoint: { name: 'CUDG', lat: -36.19228, lon: 147.77022, altSmoothed: 325 } },
    { type: 'ESS', radius: 1000, waypoint: { name: 'CORRY', lat: -36.185, lon: 147.8914, altSmoothed: 291 } },
    { radius: 200, waypoint: { name: 'CORRY', lat: -36.185, lon: 147.8914, altSmoothed: 291 } },
  ],
  sss: { type: 'RACE', direction: 'EXIT', timeGates: ['02:00:00Z', '02:15:00Z', '02:30:00Z'] },
  goal: { type: 'LINE', deadline: '08:00:00Z', finishAltitude: 50 },
};

const code = (task: XCTask) => JSON.parse(encodeTaskQR(task).slice('XCTSK:'.length));

describe('encodeTaskQR', () => {
  it('writes each part of the task under the key the XCTrack format gives it', () => {
    const data = code(TASK);
    expect(data.taskType).toBe('CLASSIC');
    expect(data.version).toBe(2);
    expect(data.to).toBe('01:00:00Z');
    expect(data.tc).toBe('04:00:00Z');
    // 1 = race, 2 = exit.
    expect(data.s).toEqual({ g: ['02:00:00Z', '02:15:00Z', '02:30:00Z'], d: 2, t: 1 });
    // 1 = line.
    expect(data.g).toEqual({ d: '08:00:00Z', t: 1, fa: 50 });
    // 2 = SSS, 3 = ESS; a take-off and a plain turnpoint have no code.
    expect(data.t.map((t: { t?: number }) => t.t)).toEqual([undefined, 2, undefined, 3, undefined]);
    expect(data.t[0]).toEqual({ n: 'ELLIOT', d: 'Mt Elliot', z: 'eudf[lpz{Emy@_X' });
  });

  it('reads back as the same start and goal', () => {
    const back = parseXCTask(encodeTaskQR(TASK));
    expect(back.sss).toEqual(TASK.sss!);
    expect(back.goal).toEqual(TASK.goal!);
    expect(back.takeoff).toEqual(TASK.takeoff!);
    expect(back.turnpoints.map((t) => t.radius)).toEqual(TASK.turnpoints.map((t) => t.radius));
    expect(back.turnpoints.findIndex((t) => t.type === 'SSS')).toBe(1);
    expect(back.turnpoints.findIndex((t) => t.type === 'ESS')).toBe(3);
  });

  it('writes an elapsed-time start and a cylinder goal', () => {
    const data = code({
      ...TASK,
      sss: { type: 'ELAPSED-TIME', direction: 'ENTER', timeGates: ['02:00:00Z'] },
      goal: { type: 'CYLINDER' },
    });
    expect(data.s).toEqual({ g: ['02:00:00Z'], d: 1, t: 2 });
    expect(data.g).toEqual({ t: 2 });
  });

  it('writes times as HH:MM:SSZ however they are stored, and no unreadable one', () => {
    const data = code({
      ...TASK,
      takeoff: { timeOpen: '1:00', timeClose: 'late' },
      sss: { type: 'RACE', direction: 'EXIT', timeGates: ['2:00', 'noon', '02:15:00'] },
      goal: { type: 'LINE', deadline: '' },
    });
    expect(data.to).toBe('01:00:00Z');
    expect('tc' in data).toBe(false);
    expect(data.s.g).toEqual(['02:00:00Z', '02:15:00Z']);
    expect(data.g).toEqual({ t: 1 });
  });

  it('never sends an instrument a gate the task does not have', () => {
    // A lone midnight gate is the .xctsk file's placeholder for "no gates".
    for (const timeGates of [undefined, [], ['00:00:00Z']]) {
      const data = code({ ...TASK, sss: { type: 'RACE', direction: 'EXIT', timeGates } });
      expect('s' in data).toBe(false);
      expect(data.t[1].t).toBe(2);
    }
    // Midnight UTC among others is a real gate: late afternoon in the Americas.
    const gates = ['23:45:00Z', '00:00:00Z'];
    expect(code({ ...TASK, sss: { type: 'RACE', direction: 'EXIT', timeGates: gates } }).s.g).toEqual(gates);
  });

  it('leaves out the FAI sphere flag, which makes XCSoar refuse the code', () => {
    expect('e' in code({ ...TASK, earthModel: 'FAI_SPHERE' })).toBe(false);
  });

  it('is only the take-off for an open-distance task, and empty for no turnpoints', () => {
    const open = code({ taskType: 'CLASSIC', version: 1, turnpoints: [TASK.turnpoints[0]] });
    expect(Object.keys(open).sort()).toEqual(['t', 'taskType', 'version']);
    expect(encodeTaskQR({ ...TASK, turnpoints: [] })).toBe('');
  });

  it('fits every sample task in one QR code, with its start and goal intact', () => {
    const dir = join(import.meta.dir, '../../samples/comps');
    let checked = 0;
    for (const comp of readdirSync(dir)) {
      let text: string;
      try {
        text = readFileSync(join(dir, comp, 'task.xctsk'), 'utf8');
      } catch {
        continue;
      }
      const task = parseXCTask(text);
      const qr = encodeTaskQR(task);
      expect(new TextEncoder().encode(qr).length, comp).toBeLessThan(XCTSK_QR_MAX_BYTES / 2);
      const back = parseXCTask(qr);
      // Some samples store "03:00:00", which the code writes as "03:00:00Z".
      const at = (times: string[] | undefined) => times?.map(parseTimeOfDayUTC);
      expect(at(back.sss?.timeGates), comp).toEqual(at(task.sss?.timeGates));
      expect(back.goal?.type, comp).toEqual(task.goal?.type);
      expect(at([back.goal?.deadline ?? '']), comp).toEqual(at([task.goal?.deadline ?? '']));
      checked++;
    }
    expect(checked).toBeGreaterThan(10);
  });
});
