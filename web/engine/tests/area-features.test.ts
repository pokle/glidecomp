import { describe, it, expect } from 'bun:test';
import { deflateRawSync } from 'node:zlib';
import {
  MAX_AREA_VERTICES,
  areaFeatureAnchor,
  areaFeatureBounds,
  areaFeatureLayer,
  areaFeatureMatches,
  areaFeaturesToGeoJSON,
  areaFeaturesToKML,
  countVertices,
  googleMyMapsId,
  looksLikeZip,
  parseAreaFeaturesKML,
  prepareAreaFeatures,
  readKmz,
  withoutHiddenLayers,
  type AreaFeature,
  type LonLat,
} from '../src/area-features';

// Shaped like Google My Maps' own KML export: shared styles reached through a
// StyleMap, names in CDATA, one Folder for each layer, HTML in descriptions,
// a 0 altitude on every vertex. The places are invented.
const MY_MAPS_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name><![CDATA[Hazards & landings]]></name>
    <description>Site hazards</description>
    <Style id="poly-FF5252-2701-77-normal">
      <LineStyle><color>ff5252ff</color><width>2.701</width></LineStyle>
      <PolyStyle><color>4d5252ff</color></PolyStyle>
    </Style>
    <Style id="poly-FF5252-2701-77-highlight">
      <LineStyle><color>ff0000ff</color><width>4</width></LineStyle>
    </Style>
    <StyleMap id="poly-FF5252-2701-77">
      <Pair><key>normal</key><styleUrl>#poly-FF5252-2701-77-normal</styleUrl></Pair>
      <Pair><key>highlight</key><styleUrl>#poly-FF5252-2701-77-highlight</styleUrl></Pair>
    </StyleMap>
    <Style id="line-C2185B-4658-nodesc-normal">
      <LineStyle><color>ff5b18c2</color><width>4.658</width></LineStyle>
    </Style>
    <StyleMap id="line-C2185B-4658-nodesc">
      <Pair><key>normal</key><styleUrl>#line-C2185B-4658-nodesc-normal</styleUrl></Pair>
    </StyleMap>
    <Style id="icon-1899-7CB342-normal">
      <IconStyle><color>ff42b37c</color><scale>1</scale></IconStyle>
    </Style>
    <StyleMap id="icon-1899-7CB342">
      <Pair><key>normal</key><styleUrl>#icon-1899-7CB342-normal</styleUrl></Pair>
    </StyleMap>
    <Folder>
      <name>Horse farm - DO NOT LAND HERE</name>
      <Placemark>
        <name>DO NOT LAND HERE</name>
        <description><![CDATA[Horse paddocks<br>Ask at the gate &amp; wait.<img src="https://example.com/x.png" />]]></description>
        <styleUrl>#poly-FF5252-2701-77</styleUrl>
        <Polygon>
          <outerBoundaryIs><LinearRing><tessellate>1</tessellate><coordinates>
              147.9466,-36.2422,0
              147.9480,-36.2422,0
              147.9480,-36.2440,0
              147.9466,-36.2440,0
              147.9466,-36.2422,0
          </coordinates></LinearRing></outerBoundaryIs>
        </Polygon>
      </Placemark>
      <Placemark>
        <name>Power line</name>
        <styleUrl>#line-C2185B-4658-nodesc</styleUrl>
        <LineString><tessellate>1</tessellate><coordinates>
            147.8932,-36.1927,0
            147.9010,-36.1950,0
            147.9100,-36.2000,0
        </coordinates></LineString>
      </Placemark>
    </Folder>
    <Folder>
      <name>Launches &amp; Landings</name>
      <Placemark>
        <name>4WD Launch Access</name>
        <description>Close the gate.</description>
        <styleUrl>#icon-1899-7CB342</styleUrl>
        <Point><coordinates>147.9759,-36.1654,0</coordinates></Point>
      </Placemark>
      <Placemark>
        <name>Two paddocks</name>
        <MultiGeometry>
          <Polygon><outerBoundaryIs><LinearRing><coordinates>1,1,0 2,1,0 2,2,0 1,1,0</coordinates></LinearRing></outerBoundaryIs></Polygon>
          <Polygon>
            <outerBoundaryIs><LinearRing><coordinates>10,10,0 14,10,0 14,14,0 10,14,0 10,10,0</coordinates></LinearRing></outerBoundaryIs>
            <innerBoundaryIs><LinearRing><coordinates>11,11,0 12,11,0 12,12,0 11,11,0</coordinates></LinearRing></innerBoundaryIs>
          </Polygon>
        </MultiGeometry>
      </Placemark>
      <Placemark><name>No shape</name></Placemark>
    </Folder>
    <Placemark><name>Loose pin</name><Point><coordinates>148.0,-36.0</coordinates></Point></Placemark>
  </Document>
</kml>`;

describe('parseAreaFeaturesKML', () => {
  const parsed = parseAreaFeaturesKML(MY_MAPS_KML);

  it('reads the document title and every placemark that has a shape', () => {
    expect(parsed.name).toBe('Hazards & landings');
    expect(parsed.features.map((f) => f.properties.name)).toEqual([
      'DO NOT LAND HERE',
      'Power line',
      '4WD Launch Access',
      'Two paddocks',
      'Two paddocks',
      'Loose pin',
    ]);
    expect(parsed.networkLinks).toEqual([]);
  });

  it('files each feature under the folder it is in', () => {
    expect(parsed.features.map((f) => f.properties.layer)).toEqual([
      'Horse farm - DO NOT LAND HERE',
      'Horse farm - DO NOT LAND HERE',
      'Launches & Landings',
      'Launches & Landings',
      'Launches & Landings',
      undefined,
    ]);
    expect(parsed.layers).toEqual([
      { name: 'Horse farm - DO NOT LAND HERE', points: 0, lines: 1, areas: 1, vertices: 8 },
      { name: 'Launches & Landings', points: 1, lines: 0, areas: 2, vertices: 14 },
      { name: '', points: 1, lines: 0, areas: 0, vertices: 1 },
    ]);
  });

  it('takes the colour of the NORMAL style, through the style map', () => {
    // KML writes aabbggrr; a reader gets #rrggbb.
    expect(parsed.features[0].properties.colour).toBe('#ff5252');
    expect(parsed.features[1].properties.colour).toBe('#c2185b');
    expect(parsed.features[2].properties.colour).toBe('#7cb342');
    expect(parsed.features[5].properties.colour).toBeUndefined();
  });

  it('keeps a description as text and drops its markup', () => {
    expect(parsed.features[0].properties.description).toBe('Horse paddocks\nAsk at the gate & wait.');
    expect(parsed.features[1].properties.description).toBeUndefined();
  });

  it('reads positions as lon, lat and does not read the altitude', () => {
    expect(parsed.features[2].geometry).toEqual({ type: 'Point', coordinates: [147.9759, -36.1654] });
    expect(parsed.features[1].geometry).toEqual({
      type: 'LineString',
      coordinates: [
        [147.8932, -36.1927],
        [147.901, -36.195],
        [147.91, -36.2],
      ],
    });
  });

  it('splits a MultiGeometry into shapes and keeps a polygon hole', () => {
    const [a, b] = parsed.features.slice(3, 5).map((f) => f.geometry);
    expect(a.type).toBe('Polygon');
    expect(b.type === 'Polygon' && b.coordinates.length).toBe(2);
    // Every ring is closed.
    for (const g of [a, b]) {
      if (g.type !== 'Polygon') throw new Error('expected a polygon');
      for (const ring of g.coordinates) expect(ring[0]).toEqual(ring[ring.length - 1]);
    }
  });

  it('reports a file that only points at another one', () => {
    const pointer = parseAreaFeaturesKML(`<kml><Document><name>Map</name><NetworkLink><name>Map</name>
      <Link><href>https://www.google.com/maps/d/kml?mid=1EL6-abcDEF_1234567890</href></Link></NetworkLink></Document></kml>`);
    expect(pointer.features).toEqual([]);
    expect(pointer.networkLinks).toEqual(['https://www.google.com/maps/d/kml?mid=1EL6-abcDEF_1234567890']);
    expect(googleMyMapsId(pointer.networkLinks[0])).toBe('1EL6-abcDEF_1234567890');
  });

  it('never throws on rubbish', () => {
    expect(parseAreaFeaturesKML('').features).toEqual([]);
    expect(parseAreaFeaturesKML('<kml><Document><Folder><Placemark><Point><coordinates>x,y</coordinates>').features).toEqual([]);
    // Out-of-range positions are left out, not clamped.
    expect(
      parseAreaFeaturesKML('<Placemark><LineString><coordinates>200,10 20,10 21,11</coordinates></LineString></Placemark>')
        .features[0].geometry
    ).toEqual({ type: 'LineString', coordinates: [[20, 10], [21, 11]] });
  });
});

describe('googleMyMapsId', () => {
  it('reads the id from the links a person copies', () => {
    const mid = '1EL6-UKKBs79GKtzDuCrTdChgGk9rSJ7J';
    for (const link of [
      `https://www.google.com/maps/d/viewer?ll=-36.04%2C147.67&z=9&mid=${mid}`,
      `https://www.google.com/maps/d/u/0/edit?mid=${mid}&usp=sharing`,
      `https://www.google.com/maps/d/embed?mid=${mid}`,
      `  https://www.google.com/maps/d/kml?mid=${mid}&forcekml=1 `,
      `https://www.google.com.au/maps/d/viewer?mid=${mid}`,
    ]) {
      expect(googleMyMapsId(link)).toBe(mid);
    }
  });

  it('refuses everything else', () => {
    for (const link of [
      '',
      'not a link',
      'https://www.google.com/maps/place/Corryong',
      'https://www.google.com/maps/d/viewer',
      'https://evil.example/maps/d/viewer?mid=1EL6-UKKBs79GKtzDuCrTdChgGk9rSJ7J',
      'https://www.google.com.evil.example/maps/d/viewer?mid=1EL6-UKKBs79GKtzDuCrTdChgGk9rSJ7J',
      'https://www.google.com/maps/d/viewer?mid=../../etc/passwd',
      'javascript:alert(1)',
    ]) {
      expect(googleMyMapsId(link)).toBeNull();
    }
  });
});

describe('prepareAreaFeatures', () => {
  const parsed = parseAreaFeaturesKML(MY_MAPS_KML);

  it('assigns ids and changes no hand-drawn shape', () => {
    const result = prepareAreaFeatures(parsed.features);
    if (!result.ok) throw new Error('expected the set to fit');
    expect(result.collection.features.map((f) => f.id)).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6']);
    expect(result.simplifiedToM).toBeUndefined();
    expect(result.collection.features.map((f) => f.geometry)).toEqual(parsed.features.map((f) => f.geometry));
    expect(result.vertices).toBe(23);
  });

  // A circle of n vertices, about 20 km across: a traced boundary.
  const circle = (n: number, lon: number): AreaFeature => {
    const ring: LonLat[] = Array.from({ length: n }, (_, i) => {
      const a = (2 * Math.PI * i) / n;
      return [lon + 0.1 * Math.cos(a), -36 + 0.1 * Math.sin(a)];
    });
    return {
      type: 'Feature',
      id: '',
      geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] },
      properties: { name: 'Shire' },
    };
  };

  it('simplifies only long outlines, and only when the set does not fit', () => {
    const paddock = parsed.features[0];
    const result = prepareAreaFeatures([paddock, circle(15_000, 147), circle(15_000, 148)]);
    if (!result.ok) throw new Error('expected the set to fit once simplified');
    expect(result.simplifiedToM).toBeGreaterThan(0);
    expect(result.vertices).toBeLessThanOrEqual(MAX_AREA_VERTICES);
    // The paddock is as it was drawn.
    expect(result.collection.features[0].geometry).toEqual(paddock.geometry);
    // The circles are still closed rings near their radius.
    const shire = result.collection.features[1].geometry;
    if (shire.type !== 'Polygon') throw new Error('expected a polygon');
    const ring = shire.coordinates[0];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(ring.length).toBeGreaterThan(20);
    for (const [lon, lat] of ring) expect(Math.hypot(lon - 147, lat + 36)).toBeCloseTo(0.1, 2);
  });

  it('refuses a set that cannot be made to fit', () => {
    // Many short lines: nothing is long enough to simplify.
    const lines: AreaFeature[] = Array.from({ length: 300 }, (_, i) => ({
      type: 'Feature',
      id: '',
      geometry: {
        type: 'LineString',
        coordinates: Array.from({ length: 100 }, (_, j) => [147 + j * 0.001, -36 + i * 0.001 + (j % 2) * 0.0005] as LonLat),
      },
      properties: { name: `Line ${i}` },
    }));
    const result = prepareAreaFeatures(lines);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('too-many-vertices');
  });

  it('rounds positions to six decimals', () => {
    const result = prepareAreaFeatures([
      { type: 'Feature', id: '', geometry: { type: 'Point', coordinates: [147.123456789, -36.987654321] }, properties: { name: 'P' } },
    ]);
    if (!result.ok) throw new Error('expected the set to fit');
    expect(result.collection.features[0].geometry).toEqual({ type: 'Point', coordinates: [147.123457, -36.987654] });
  });
});

describe('reading a set', () => {
  const result = prepareAreaFeatures(parseAreaFeaturesKML(MY_MAPS_KML).features);
  if (!result.ok) throw new Error('expected the set to fit');
  const [paddock, powerLine, launch] = result.collection.features;

  it('finds a feature by its name, its description or its layer', () => {
    expect(areaFeatureMatches(paddock, 'do not land')).toBe(true);
    expect(areaFeatureMatches(paddock, 'gate')).toBe(true);
    expect(areaFeatureMatches(powerLine, 'horse farm')).toBe(true);
    expect(areaFeatureMatches(launch, 'horse')).toBe(false);
  });

  it('leaves out the layers a reader hid, and nothing else', () => {
    const layers = result.collection.features.map(areaFeatureLayer);
    const hidden = withoutHiddenLayers(result.collection, [powerLine.properties.layer ?? '', 'No such layer']);
    expect(hidden.features.map(areaFeatureLayer)).toEqual(layers.filter((l) => l !== powerLine.properties.layer));
    // Nothing hidden is the same set, not a copy of it.
    expect(withoutHiddenLayers(result.collection, [])).toBe(result.collection);
  });

  it('has a box and a place to fly to', () => {
    expect(areaFeatureBounds(paddock.geometry)).toEqual({ west: 147.9466, south: -36.244, east: 147.948, north: -36.2422 });
    // A line's anchor is ON the line.
    expect(areaFeatureAnchor(powerLine.geometry)).toEqual([147.901, -36.195]);
    expect(areaFeatureAnchor(launch.geometry)).toEqual([147.9759, -36.1654]);
    expect(countVertices(paddock.geometry)).toBe(5);
  });

  it('writes KML that reads back as the same set', () => {
    const again = prepareAreaFeatures(parseAreaFeaturesKML(areaFeaturesToKML(result.collection, 'A & B <map>')).features);
    if (!again.ok) throw new Error('expected the set to fit');
    expect(again.collection).toEqual(result.collection);
    expect(parseAreaFeaturesKML(areaFeaturesToKML(result.collection, 'A & B <map>')).name).toBe('A & B <map>');
  });

  it('writes GeoJSON with simplestyle colours', () => {
    const geojson = JSON.parse(areaFeaturesToGeoJSON(result.collection)) as {
      type: string;
      features: Array<{ geometry: unknown; properties: Record<string, string> }>;
    };
    expect(geojson.type).toBe('FeatureCollection');
    expect(geojson.features).toHaveLength(6);
    expect(geojson.features[0].properties).toMatchObject({ name: 'DO NOT LAND HERE', stroke: '#ff5252', fill: '#ff5252' });
    expect(geojson.features[1].properties).toMatchObject({ stroke: '#c2185b' });
    expect(geojson.features[1].properties.fill).toBeUndefined();
    expect(geojson.features[2].properties['marker-color']).toBe('#7cb342');
    expect(geojson.features[0].geometry).toEqual(paddock.geometry);
  });
});

describe('readKmz', () => {
  // A zip of one entry, written by hand: local header, data, central
  // directory, end record.
  const zip = (name: string, content: string, deflate: boolean): Uint8Array => {
    const raw = new TextEncoder().encode(content);
    const data = deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
    const nameBytes = new TextEncoder().encode(name);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, deflate ? 8 : 0, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, deflate ? 8 : 0, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, 0, true);
    central.set(nameBytes, 46);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, 1, true);
    ev.setUint16(10, 1, true);
    ev.setUint32(12, central.length, true);
    ev.setUint32(16, local.length + data.length, true);
    return new Uint8Array([...local, ...data, ...central, ...end]);
  };

  it('unpacks a deflated doc.kml', async () => {
    const bytes = zip('doc.kml', MY_MAPS_KML, true);
    expect(looksLikeZip(bytes)).toBe(true);
    expect(await readKmz(bytes)).toBe(MY_MAPS_KML);
  });

  it('unpacks a stored one', async () => {
    expect(await readKmz(zip('files/map.kml', '<kml/>', false))).toBe('<kml/>');
  });

  it('refuses an archive with no KML, and bytes that are no archive', async () => {
    expect(looksLikeZip(new TextEncoder().encode('<kml/>'))).toBe(false);
    await expect(readKmz(zip('readme.txt', 'hello', false))).rejects.toThrow('no KML document');
    await expect(readKmz(new TextEncoder().encode('<kml></kml> padding padding padding'))).rejects.toThrow('not a zip');
  });
});
