import { describe, expect, it } from 'vitest';
import { parseAirScoreUrl } from './airscore-client';

describe('parseAirScoreUrl', () => {
  it('reads the track, competition and task from a tracklog link', () => {
    expect(parseAirScoreUrl('https://xc.highcloud.net/tracklog_map.html?trackid=43826&comPk=466&tasPk=2030'))
      .toEqual({ trackId: '43826', comPk: 466, tasPk: 2030 });
  });

  it('takes either capitalisation of each parameter', () => {
    expect(parseAirScoreUrl('https://x.test/?trackId=1&compk=2&taspk=3')).toEqual({ trackId: '1', comPk: 2, tasPk: 3 });
  });

  it('is null for a link missing one, or not a link', () => {
    expect(parseAirScoreUrl('https://x.test/?trackid=1&comPk=2')).toBeNull();
    expect(parseAirScoreUrl('not a url')).toBeNull();
  });
});
