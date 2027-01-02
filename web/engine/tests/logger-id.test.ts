import { describe, it, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { igcLoggerId } from '../src/logger-id';
import { SCORING_ROOTS, ENGINE_SRC_DIR } from '../../scripts/scoring-fingerprint';
import { directorySourceTree, scoringSourceFiles } from '../../scripts/scoring-source-closure';

/** A file that opens with this A record and then carries a header and a fix. */
const file = (a: string) => `${a}\r\nHFDTE011226\r\nB0241393548604S14300313EA0008800101\r\n`;

describe('igcLoggerId', () => {
  // The shapes are the ones pilots' own files carried; the values are made up.
  it('reads the UUID XCTrack writes per install', () => {
    expect(igcLoggerId(file('AXCT1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed'))).toBe(
      'XCT:1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed'
    );
  });

  it("reads SeeYou Navigator's hex ID, whatever its case", () => {
    expect(igcLoggerId(file('AXNA0F1E2D3C4B5A69788796A5B4C3D2E1F0'))).toBe(
      'XNA:0f1e2d3c4b5a69788796a5b4c3d2e1f0'
    );
    expect(igcLoggerId(file('AXNA0f1e2d3c4b5a69788796a5b4c3d2e1f0'))).toBe(
      'XNA:0f1e2d3c4b5a69788796a5b4c3d2e1f0'
    );
  });

  it("reads a Flymaster tracker's serial and not its version", () => {
    expect(igcLoggerId(file('AXFMSFP Flymaster Live, V1.0, S/N 123456'))).toBe('XFM:123456');
    // A firmware update must not make it a different device.
    expect(igcLoggerId(file('AXFMSFP Flymaster Live, V2.31, S/N 123456'))).toBe('XFM:123456');
  });

  it('reads a serial the logger labels, however it writes the label', () => {
    expect(igcLoggerId(file('AXFM Flymaster NAV SN01234 SW2.03h'))).toBe('XFM:01234');
    expect(igcLoggerId(file('AXSX Skytraxx 3.0, Serial no: 4411207'))).toBe('XSX:4411207');
    expect(igcLoggerId(file('AXAB Tracker ID=77120'))).toBe('XAB:77120');
  });

  it('leaves out the dashes around a serial, and keeps those inside it', () => {
    expect(igcLoggerId(file('AXFM Tracker S/N --123456--'))).toBe('XFM:123456');
    expect(igcLoggerId(file('AXAB Tracker SN -12-3456-'))).toBe('XAB:12-3456');
    expect(igcLoggerId(file('AXAB Tracker SN ------'))).toBeNull();
  });

  it('reads the serial that follows an approved manufacturer code', () => {
    expect(igcLoggerId(file('AFLY05094'))).toBe('FLY:05094');
    expect(igcLoggerId(file('AFLA6NG'))).toBe('FLA:6ng');
    // The flight-of-the-day suffix some recorders add is not part of it.
    expect(igcLoggerId(file('ALXV2ABFLIGHT:1'))).toBe('LXV:2ab');
    expect(igcLoggerId(file('ALXV2ABFLIGHT:2'))).toBe('LXV:2ab');
  });

  describe('a file that does not name its device says nothing', () => {
    it.each([
      ['Free Flyers Logbook', 'AXXXFFL Free Flyers Logbook'],
      ['Flyskyhy', 'AXFH000'],
      ['a tracklog AirScore rewrote', 'AXXXZZZairScore'],
      ['XCSoar', 'AXCSAAA'],
      ['a placeholder serial', 'AFLY00000'],
      ['an approved code with a placeholder', 'AFLA000'],
      ['a bare manufacturer code', 'AXCT'],
      // Every phone on one build writes the same number: an ID that two
      // pilots share proposes one of them to the other.
      ['an app that prints its build number', 'AXGG Gaggle 5.2.1 build 20240312'],
      ['a version and a model number', 'AXOU Oudie N 10.20.300 model 5000'],
      ['a word that only starts like a serial label', 'AXSN Snowbird 12345'],
      ['the fixture the worker tests upload', 'AXCT001Test'],
    ])('%s', (_name, a) => {
      expect(igcLoggerId(file(a))).toBeNull();
    });

    it('a file with no A record', () => {
      expect(igcLoggerId('HFDTE011226\r\nB0241393548604S14300313EA0008800101\r\n')).toBeNull();
      expect(igcLoggerId('')).toBeNull();
    });

    it('an A that is not the first record', () => {
      expect(igcLoggerId('HFDTE011226\r\nAXCT1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed\r\n')).toBeNull();
    });
  });

  it('reads past a byte-order mark and a blank first line', () => {
    expect(igcLoggerId('﻿AXFMSFP Flymaster Live, V1.0, S/N 123456\nHFDTE011226\n')).toBe(
      'XFM:123456'
    );
    expect(igcLoggerId('\r\nAXFMSFP Flymaster Live, V1.0, S/N 123456\r\n')).toBe('XFM:123456');
  });

  // SEC-116 regression: the time taken grew with the square of the run.
  it('reads a long run of dashes in one pass', () => {
    const started = performance.now();
    igcLoggerId(`AXFMx${'-'.repeat(200_000)}x\nHFDTE011226\n`);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('reads the bundled samples as their loggers wrote them', () => {
    const tracks = join(import.meta.dir, '../../frontend/public/data/tracks');
    const read = (name: string) => igcLoggerId(readFileSync(join(tracks, name), 'latin1'));
    // A SeeYou Navigator recording: a device ID.
    expect(read('2025-01-05-Tushar-Corryong.igc')).toMatch(/^XNA:[0-9a-f]{32}$/);
    // A Flyskyhy recording: "AXFH000", which names no device.
    expect(read('2026-03-08-Tushar-bells-to-apollo.IGC')).toBeNull();
  });

  // Nothing here can move a score, so it must never roll the engine generation
  // (docs/scoring-version.md). It would if igc-parser.ts ever imported it.
  it('stays outside the scoring closure', () => {
    const files = scoringSourceFiles(SCORING_ROOTS, directorySourceTree(ENGINE_SRC_DIR));
    expect(files).not.toContain('logger-id.ts');
  });
});
