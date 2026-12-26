import { launch } from './lib/browser.mjs';
import { createChecker, DEV_URL } from './ui-lib.mjs';

const check = createChecker('data');
const { browser, page, errors } = await launch({ width: 1280, height: 800 });
page.setDefaultTimeout(60000);
let routingRequests = 0;
page.on('request', (request) => {
  if (request.url().includes('api.geoapify.com/v1/routing')) {
    routingRequests += 1;
  }
});
await page.goto(DEV_URL);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => Boolean(window.__data));

const summarize = (trip) =>
  page.evaluate(async (input) => {
    const { resolveRoute, haversineKm } = window.__data;
    const legs = await resolveRoute(input);
    return legs.map((leg) => {
      let maxLngJump = 0;
      let maxSegmentKm = 0;
      let finite = true;
      for (let i = 0; i < leg.coords.length; i += 1) {
        const point = leg.coords[i];
        finite = finite && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[1]) <= 90;
        if (i > 0) {
          maxLngJump = Math.max(maxLngJump, Math.abs(point[0] - leg.coords[i - 1][0]));
          maxSegmentKm = Math.max(maxSegmentKm, haversineKm(leg.coords[i - 1], point));
        }
      }
      const first = leg.coords[0];
      const last = leg.coords[leg.coords.length - 1];
      const turns = (last[0] - leg.to.lng) / 360;
      return {
        mode: leg.mode,
        routed: leg.routed,
        points: leg.coords.length,
        distanceKm: leg.distanceKm,
        directKm: haversineKm([leg.from.lng, leg.from.lat], [leg.to.lng, leg.to.lat]),
        startExact: first[0] === leg.from.lng && first[1] === leg.from.lat,
        endLatExact: last[1] === leg.to.lat,
        endTurns: turns,
        endLngAligned: Math.abs(turns - Math.round(turns)) < 1e-9,
        lastLng: last[0],
        maxLngJump,
        maxSegmentKm,
        finite,
        fromId: leg.from.id,
        toId: leg.to.id,
      };
    });
  }, trip);

const baseChecks = (name, legs, expectedModes) => {
  check.ok(legs.length === expectedModes.length, `${name}: one entry per leg`, legs.length);
  legs.forEach((leg, index) => {
    const tag = `${name} leg ${index} (${leg.mode})`;
    check.ok(leg.mode === expectedModes[index], `${tag}: mode kept`, leg.mode);
    check.ok(leg.startExact, `${tag}: starts exactly at stop`);
    check.ok(leg.endLatExact && leg.endLngAligned, `${tag}: ends exactly at stop`, leg);
    check.ok(leg.finite, `${tag}: finite coordinates`);
    check.ok(leg.maxLngJump <= 180, `${tag}: continuous longitudes`, leg.maxLngJump);
    check.ok(leg.distanceKm >= leg.directKm * 0.999, `${tag}: distance not shorter than direct`, leg);
    if (leg.routed && leg.mode === 'boat') {
      check.ok(leg.points <= 3000 && leg.points >= 2, `${tag}: sea point cap`, leg.points);
    } else if (leg.routed) {
      check.ok(leg.points <= 3000 && leg.points >= 2, `${tag}: road point cap`, leg.points);
      check.ok(leg.distanceKm <= leg.directKm * 2.6 + 5, `${tag}: road distance plausible`, leg);
    } else {
      check.ok(leg.points >= 64 && leg.points <= 2000, `${tag}: great-circle point range`, leg.points);
      check.ok(Math.abs(leg.distanceKm - leg.directKm) <= leg.directKm * 0.002 + 0.01, `${tag}: great-circle length`, leg);
      check.ok(leg.maxSegmentKm <= 21, `${tag}: segments about 20 km or less`, leg.maxSegmentKm);
    }
  });
};

const demo = await page.evaluate(() => window.__data.createDemoTrip());
check.ok(demo.stops.length === 5 && demo.legs.length === 4, 'demo: five stops, four legs');
check.ok(['plane', 'car', 'train', 'boat'].every((mode) => demo.legs.some((leg) => leg.mode === mode)), 'demo: mixes plane, car, train, boat');
check.ok(demo.stops.every((stop) => stop.name && stop.country && /^[A-Z]{2}$/.test(stop.countryCode)), 'demo: names, countries, ISO codes');
check.ok(demo.legs.every((leg) => leg.customVehicle === undefined), 'demo: no custom vehicle flags');

const defaults = await page.evaluate(() => window.__data.createDefaultTrip());
check.ok(defaults.stops.length === 0 && defaults.legs.length === 0, 'default: empty trip');
const ds = defaults.settings;
check.ok(
  ds.title === '' && ds.aspect === '9:16' && ds.mapStyle === 'satellite' && ds.carColor === '#d62839' && ds.speed === 1 && ds.vehicleScale === 1 && ds.zoomOffset === 0 && ds.rotateCamera === true && ds.units === 'km' && ds.fps === 30 && ds.showTitle && ds.showLabels && ds.showFlags && ds.showDistance && ds.showMapBorders && ds.showMapCountries && ds.mapCities === 'capitals' && ds.pitch >= 40 && ds.pitch <= 60 && ds.lineWidth >= 3 && ds.lineWidth <= 5 && /^#[0-9a-f]{6}$/.test(ds.lineColor),
  'default: settings',
  ds,
);

const mapDetails = await page.evaluate(() => {
  const read = (settings) => {
    const parsed = window.__data.parseTrip({ stops: [], settings }).settings;
    return [parsed.showMapBorders, parsed.showMapCountries, parsed.mapCities].join(',');
  };
  return {
    legacyOffSatellite: read({ mapStyle: 'satellite', showMapLabels: false }),
    legacyOffStreets: read({ mapStyle: 'streets', showMapLabels: false }),
    legacyOn: read({ mapStyle: 'satellite', showMapLabels: true }),
    explicit: read({ showMapLabels: false, showMapBorders: true, showMapCountries: true, mapCities: 'capitals' }),
    invalid: read({ mapCities: 'towns' }),
  };
});
check.ok(mapDetails.legacyOffSatellite === 'false,false,none', 'map details: old satellite trip with labels off keeps borders and names off', mapDetails);
check.ok(mapDetails.legacyOffStreets === 'true,false,none', 'map details: old streets trip with labels off keeps its borders', mapDetails);
check.ok(mapDetails.legacyOn === 'true,true,capitals', 'map details: old trip with labels on uses default map details', mapDetails);
check.ok(mapDetails.explicit === 'true,true,capitals', 'map details: new settings win over the old flag', mapDetails);
check.ok(mapDetails.invalid === 'true,true,capitals', 'map details: unknown city mode falls back to capitals', mapDetails);

routingRequests = 0;
const demoLegs = await summarize(demo);
console.log('demo', JSON.stringify(demoLegs.map((leg) => [leg.mode, leg.routed, leg.points, Math.round(leg.distanceKm), Math.round(leg.directKm)])));
baseChecks('demo', demoLegs, demo.legs.map((leg) => leg.mode));
demoLegs.forEach((leg, index) => {
  check.ok(leg.mode === 'boat' || leg.routed === (leg.mode === 'car'), `demo leg ${index}: routed flag`, leg.routed);
  check.ok(leg.fromId === demo.stops[index].id && leg.toId === demo.stops[index + 1].id, `demo leg ${index}: from/to stops`);
});
check.ok(routingRequests === 1, 'demo: one routing request for the single car leg', routingRequests);

routingRequests = 0;
const restyled = structuredClone(demo);
restyled.settings.lineColor = '#19d3ff';
restyled.settings.speed = 2;
restyled.settings.title = 'Changed';
const again = await summarize(restyled);
check.ok(routingRequests === 0, 'cache: settings edits do not refetch the road route', routingRequests);
check.ok(again[2].routed && again[2].points === demoLegs[2].points, 'cache: same road geometry served');

const stop = (id, name, lng, lat) => ({ id, name, lng, lat });
const pacific = {
  stops: [stop('a', 'Tokyo', 139.6917, 35.6895), stop('b', 'Honolulu', -157.8583, 21.3069), stop('c', 'Suva', 178.4419, -18.1416), stop('d', 'Apia', -171.7667, -13.8333), stop('e', 'Auckland', 174.7633, -36.8485), stop('f', 'Los Angeles', -118.2437, 34.0522)],
  legs: ['plane', 'plane', 'boat', 'plane', 'train'].map((mode, index) => ({ id: `p${index}`, mode })),
  settings: defaults.settings,
};
const pacificLegs = await summarize(pacific);
console.log('pacific', JSON.stringify(pacificLegs.map((leg) => [leg.mode, leg.points, Math.round(leg.distanceKm), leg.endTurns, Number(leg.lastLng.toFixed(3)), Number(leg.maxLngJump.toFixed(3))])));
baseChecks('pacific', pacificLegs, pacific.legs.map((leg) => leg.mode));
check.ok(pacificLegs.every((leg) => leg.mode === 'boat' || !leg.routed), 'pacific: plane and train legs are not routed');
check.ok(pacificLegs[0].endTurns === 1 && Math.abs(pacificLegs[0].lastLng - 202.1417) < 1e-6, 'pacific: Tokyo to Honolulu ends at unwrapped longitude', pacificLegs[0]);
check.ok(pacificLegs[1].endTurns === -1, 'pacific: Honolulu to Suva unwraps westward', pacificLegs[1].endTurns);
check.ok(Number.isInteger(pacificLegs[2].endTurns) && (pacificLegs[2].routed || pacificLegs[2].endTurns === 1), 'pacific: Suva to Apia boat leg stays unwrapped', pacificLegs[2].endTurns);
check.ok(pacificLegs[3].endTurns === -1, 'pacific: Apia to Auckland unwraps westward', pacificLegs[3].endTurns);
check.ok(pacificLegs.every((leg) => leg.maxLngJump < 5), 'pacific: no large longitude steps', pacificLegs.map((leg) => leg.maxLngJump));
check.ok(Math.abs(pacificLegs[0].distanceKm - 6200) < 150, 'pacific: Tokyo to Honolulu about 6200 km', pacificLegs[0].distanceKm);
check.ok(Math.abs(pacificLegs[4].distanceKm - 10480) < 200, 'pacific: Auckland to Los Angeles about 10480 km', pacificLegs[4].distanceKm);

const far = {
  stops: [stop('m', 'Madrid', -3.7038, 40.4168), stop('w', 'Wellington', 174.7762, -41.2866), stop('n', 'North', 10, 89.5), stop('s', 'Other side', -170, 89.5), stop('s2', 'Same', -170, 89.5)],
  legs: ['plane', 'plane', 'plane', 'car'].map((mode, index) => ({ id: `f${index}`, mode })),
  settings: defaults.settings,
};
const farLegs = await summarize(far);
console.log('far', JSON.stringify(farLegs.map((leg) => [leg.mode, leg.points, Math.round(leg.distanceKm), Number(leg.maxSegmentKm.toFixed(2)), Number(leg.maxLngJump.toFixed(2))])));
baseChecks('far', farLegs, far.legs.map((leg) => leg.mode));
check.ok(farLegs[0].points <= 2000 && farLegs[0].points > 900, 'far: near-antipodal leg densified under the cap', farLegs[0].points);
check.ok(farLegs[3].points >= 64 && farLegs[3].distanceKm === 0 && !farLegs[3].routed, 'far: zero-length car leg falls back', farLegs[3]);

const flight = (from, to, mode = 'plane') =>
  page.evaluate(
    async ([start, end, legMode]) => {
      const { resolveRoute, haversineKm, interpolateGreatCircle, createDefaultTrip } = window.__data;
      const trip = {
        stops: [
          { id: 'a', name: 'A', lng: start[0], lat: start[1] },
          { id: 'b', name: 'B', lng: end[0], lat: end[1] },
        ],
        legs: [{ id: 'l', mode: legMode }],
        settings: createDefaultTrip().settings,
      };
      const [leg] = await resolveRoute(trip);
      const coords = leg.coords;
      const rad = Math.PI / 180;
      const bearing = (p, q) => {
        const y = Math.sin((q[0] - p[0]) * rad) * Math.cos(q[1] * rad);
        const x = Math.cos(p[1] * rad) * Math.sin(q[1] * rad) - Math.sin(p[1] * rad) * Math.cos(q[1] * rad) * Math.cos((q[0] - p[0]) * rad);
        return Math.atan2(y, x) / rad;
      };
      let maxTurn = 0;
      let maxJump = 0;
      let maxLat = 0;
      let length = 0;
      for (let i = 0; i < coords.length; i += 1) {
        maxLat = Math.max(maxLat, Math.abs(coords[i][1]));
        if (i > 0) {
          maxJump = Math.max(maxJump, Math.abs(coords[i][0] - coords[i - 1][0]));
          length += haversineKm(coords[i - 1], coords[i]);
        }
        if (i > 0 && i < coords.length - 1) {
          const turn = bearing(coords[i], coords[i + 1]) - (bearing(coords[i], coords[i - 1]) + 180);
          maxTurn = Math.max(maxTurn, Math.abs(((turn + 540) % 360) - 180));
        }
      }
      let baseMaxLat = 0;
      for (let i = 0; i <= 400; i += 1) {
        baseMaxLat = Math.max(baseMaxLat, Math.abs(interpolateGreatCircle(start, end, i / 400)[1]));
      }
      const middle = coords[(coords.length - 1) / 2];
      const greatMiddle = interpolateGreatCircle(start, end, 0.5);
      const direct = haversineKm(start, end);
      const last = coords[coords.length - 1];
      return {
        points: coords.length,
        direct,
        distanceKm: leg.distanceKm,
        length,
        offsetKm: middle ? haversineKm(middle, greatMiddle) : null,
        latShift: middle ? middle[1] - greatMiddle[1] : null,
        lngShift: middle ? middle[0] - greatMiddle[0] - Math.round((middle[0] - greatMiddle[0]) / 360) * 360 : null,
        maxTurn,
        maxJump,
        maxLat,
        baseMaxLat,
        startExact: coords[0][0] === start[0] && coords[0][1] === start[1],
        endExact: last[1] === end[1] && Math.abs((last[0] - end[0]) / 360 - Math.round((last[0] - end[0]) / 360)) < 1e-9,
        endTurns: Math.round((last[0] - end[0]) / 360),
      };
    },
    [from, to, mode],
  );

const WARSAW = [21.0122, 52.2297];
const LISBON = [-9.1393, 38.7223];
const arcWest = await flight(WARSAW, LISBON);
console.log('arc Warsaw-Lisbon', JSON.stringify(arcWest));
check.ok(arcWest.offsetKm / arcWest.direct > 0.17 && arcWest.offsetKm / arcWest.direct < 0.19, 'arc: midpoint displaced by about 18% of the distance', arcWest.offsetKm / arcWest.direct);
check.ok(arcWest.latShift > 2, 'arc: westbound flight bows toward the north', arcWest.latShift);
check.ok(Math.abs(arcWest.distanceKm - arcWest.direct) < 1e-9, 'arc: distanceKm is the great-circle distance of the stops', [arcWest.distanceKm, arcWest.direct]);
check.ok(arcWest.length > arcWest.direct * 1.03 && arcWest.length < arcWest.direct * 1.12, 'arc: drawn path is visibly longer than the straight one', arcWest.length / arcWest.direct);
check.ok(arcWest.startExact && arcWest.endExact, 'arc: exact endpoints');
check.ok(arcWest.points >= 64 && arcWest.points <= 2000 && arcWest.points % 2 === 1, 'arc: point count in range', arcWest.points);
check.ok(arcWest.maxTurn < 3, 'arc: small turn angle between segments', arcWest.maxTurn);
const arcEast = await flight(LISBON, WARSAW);
check.ok(arcEast.latShift > 2 && Math.abs(arcEast.offsetKm - arcWest.offsetKm) < 1, 'arc: eastbound flight bows to the same northern side', arcEast);
const arcShort = await flight([2.1686, 41.3874], [5.3698, 43.2965]);
console.log('arc short', JSON.stringify(arcShort));
check.ok(arcShort.points >= 64 && arcShort.maxTurn < 3, 'arc: short hop stays smooth at the minimum point count', arcShort);
check.ok(arcShort.offsetKm / arcShort.direct > 0.17 && arcShort.offsetKm / arcShort.direct < 0.19 && arcShort.latShift > 0, 'arc: short hop bows north by about 18%', arcShort);
const arcSouth = await flight([10.7522, 59.9139], [18.4241, -33.9249]);
const arcNorth = await flight([18.4241, -33.9249], [10.7522, 59.9139]);
console.log('arc north-south', JSON.stringify([arcSouth.lngShift, arcNorth.lngShift, arcSouth.offsetKm]));
check.ok(arcSouth.lngShift > 1, 'arc: southbound flight bows to the left of travel (east)', arcSouth.lngShift);
check.ok(arcNorth.lngShift < -1, 'arc: northbound flight bows to the left of travel (west)', arcNorth.lngShift);
check.ok(Math.abs(arcSouth.offsetKm - 700) < 5, 'arc: long north-south flight uses the capped bow', arcSouth.offsetKm);
const arcPacific = await flight([139.6917, 35.6895], [-157.8583, 21.3069]);
console.log('arc Tokyo-Honolulu', JSON.stringify(arcPacific));
check.ok(arcPacific.maxJump < 2 && arcPacific.endTurns === 1 && arcPacific.startExact && arcPacific.endExact, 'arc: antimeridian flight stays continuous', arcPacific);
check.ok(arcPacific.latShift > 2 && Math.abs(arcPacific.offsetKm - 700) < 5 && arcPacific.maxTurn < 3, 'arc: antimeridian flight bows north with the capped bow', arcPacific);
check.ok(Math.abs(arcPacific.distanceKm - arcPacific.direct) < 1e-9, 'arc: antimeridian distance is the great-circle distance');
const arcLong = await flight([-60, 5], [75, 10]);
console.log('arc 15000 km', JSON.stringify(arcLong));
check.ok(arcLong.direct > 14500 && arcLong.direct < 15500, 'arc: long test flight is about 15000 km', arcLong.direct);
check.ok(Math.abs(arcLong.offsetKm - 700) < 5 && arcLong.offsetKm / arcLong.direct < 0.05, 'arc: bow capped at about 700 km', arcLong.offsetKm);
check.ok(arcLong.latShift > 0 && arcLong.maxTurn < 3 && arcLong.points <= 2000 && Math.abs(arcLong.distanceKm - arcLong.direct) < 1e-9, 'arc: long flight is smooth, capped and bows north', arcLong);
const arcPolar = await flight([-74.006, 40.7128], [103.8198, 1.3521]);
console.log('arc polar', JSON.stringify(arcPolar));
check.ok(arcPolar.maxLat <= Math.max(80, arcPolar.baseMaxLat) + 0.05 && arcPolar.maxJump <= 180 && arcPolar.startExact && arcPolar.endExact, 'arc: polar route is not pushed closer to the pole', arcPolar);
const arcArctic = await flight([-21.9426, 64.1466], [-149.9003, 61.2181]);
console.log('arc arctic', JSON.stringify(arcArctic));
check.ok(arcArctic.baseMaxLat < 80 && arcArctic.maxLat <= 80.0001, 'arc: bow shrinks so the path stays away from the pole', [arcArctic.baseMaxLat, arcArctic.maxLat]);
check.ok(arcArctic.maxJump < 20 && arcArctic.maxTurn < 6, 'arc: high-latitude flight stays continuous and smooth', arcArctic);
const railStraight = await flight(WARSAW, LISBON, 'train');
check.ok(railStraight.offsetKm < 12 && Math.abs(railStraight.length - railStraight.direct) < 1, 'arc: train keeps the plain great-circle path', railStraight.offsetKm);

const seaTrip = {
  stops: [stop('l', 'Lisbon', -9.1393, 38.7223), stop('b', 'Barcelona', 2.1686, 41.3874), stop('g', 'Genoa', 8.9463, 44.4056)],
  legs: [{ id: 's0', mode: 'boat' }, { id: 's1', mode: 'boat' }],
  settings: defaults.settings,
};
const seaLegs = await summarize(seaTrip);
console.log('sea', JSON.stringify(seaLegs.map((leg) => [leg.mode, leg.routed, leg.points, Math.round(leg.distanceKm), Math.round(leg.directKm), Number(leg.maxSegmentKm.toFixed(1))])));
baseChecks('sea', seaLegs, ['boat', 'boat']);
check.ok(!seaLegs[0].routed || seaLegs[0].distanceKm > seaLegs[0].directKm * 1.15, 'sea: a routed Lisbon to Barcelona leg goes around Iberia instead of straight across it', seaLegs[0]);
check.ok(seaLegs[0].routed || Math.abs(seaLegs[0].distanceKm - seaLegs[0].directKm) < 1, 'sea: an unrouted boat leg is the great-circle fallback', seaLegs[0]);

routingRequests = 0;
const drive = {
  stops: [stop('l', 'Lisbon', -9.1393, 38.7223), stop('w', 'Warsaw', 21.0122, 52.2297), stop('k', 'Krakow', 19.945, 50.0647)],
  legs: [{ id: 'd0', mode: 'car' }, { id: 'd1', mode: 'walk' }],
  settings: defaults.settings,
};
const driveLegs = await summarize(drive);
console.log('drive', JSON.stringify(driveLegs.map((leg) => [leg.mode, leg.routed, leg.points, Math.round(leg.distanceKm), Math.round(leg.directKm)])));
baseChecks('drive', driveLegs, ['car', 'walk']);
check.ok(driveLegs[0].routed && driveLegs[1].routed, 'drive: car and walk legs follow roads', driveLegs.map((leg) => leg.routed));
check.ok(driveLegs[0].points > 1500 && driveLegs[0].points <= 3000, 'drive: long road decimated to the cap', driveLegs[0].points);
check.ok(driveLegs[0].distanceKm > 3000 && driveLegs[0].distanceKm < 3700, 'drive: Lisbon to Warsaw road length plausible', driveLegs[0].distanceKm);
check.ok(routingRequests === 2, 'drive: two routing requests', routingRequests);

const expectedBlocked = [];
const ocean = {
  stops: [stop('l', 'Lisbon', -9.1393, 38.7223), stop('ny', 'New York', -74.006, 40.7128)],
  legs: [{ id: 'o0', mode: 'car' }],
  settings: defaults.settings,
};
const beforeOcean = errors.length;
const oceanLegs = await summarize(ocean);
console.log('ocean', JSON.stringify(oceanLegs.map((leg) => [leg.mode, leg.routed, leg.points, Math.round(leg.distanceKm)])));
baseChecks('ocean', oceanLegs, ['car']);
check.ok(oceanLegs[0].routed === false, 'ocean: no road route falls back to great-circle', oceanLegs[0].routed);
expectedBlocked.push(...errors.splice(beforeOcean));

const gated = {
  stops: [stop('s', 'Sagrada Familia', 2.1744, 41.4036), stop('g', 'Park Guell', 2.1527, 41.4145), stop('m', 'Madrid', -3.7038, 40.4168)],
  legs: [{ id: 'g0', mode: 'car' }, { id: 'g1', mode: 'car' }],
  settings: defaults.settings,
};
const beforeGated = errors.length;
const gatedLegs = await summarize(gated);
console.log('gated', JSON.stringify(gatedLegs.map((leg) => [leg.mode, leg.routed, leg.points, Math.round(leg.distanceKm), Math.round(leg.directKm)])));
baseChecks('gated', gatedLegs, ['car', 'car']);
check.ok(gatedLegs[0].routed && gatedLegs[0].distanceKm > gatedLegs[0].directKm, 'gated: short leg into a pedestrian-only area follows paths', gatedLegs[0]);
check.ok(gatedLegs[1].routed && gatedLegs[1].distanceKm > 550 && gatedLegs[1].distanceKm < 750, 'gated: long leg out of a pedestrian-only area routes from a nearby road', gatedLegs[1]);
expectedBlocked.push(...errors.splice(beforeGated));

await page.route('**/api.geoapify.com/v1/routing**', (route) => route.abort());
await page.evaluate(() => window.__data.clearRouteCache());
const beforeBlocked = errors.length;
routingRequests = 0;
const blockedLegs = await summarize(demo);
console.log('blocked', JSON.stringify(blockedLegs.map((leg) => [leg.mode, leg.routed, leg.points, Math.round(leg.distanceKm)])));
baseChecks('blocked', blockedLegs, demo.legs.map((leg) => leg.mode));
check.ok(blockedLegs.every((leg) => leg.mode === 'boat' || leg.routed === false), 'blocked: routing unreachable gives routed false on land legs', blockedLegs.map((leg) => leg.routed));
check.ok(blockedLegs[2].points >= 64 && Math.abs(blockedLegs[2].distanceKm - blockedLegs[2].directKm) < 1, 'blocked: car leg is a great-circle path');
check.ok(routingRequests >= 1, 'blocked: routing was attempted', routingRequests);
expectedBlocked.push(...errors.splice(beforeBlocked));
check.ok(expectedBlocked.every((message) => /Failed to load resource/.test(message)), 'only network-level messages from refused routing requests', expectedBlocked);
await page.unroute('**/api.geoapify.com/v1/routing**');
const recovered = await summarize(demo);
check.ok(recovered[2].routed === true, 'recovery: failed requests are not cached');

const aborted = await page.evaluate(async () => {
  const controller = new AbortController();
  controller.abort();
  try {
    await window.__data.resolveRoute(window.__data.createDemoTrip(), controller.signal);
    return 'resolved';
  } catch (error) {
    return error.name;
  }
});
check.ok(aborted === 'AbortError', 'abort: pre-aborted signal rejects with AbortError', aborted);
const abortedLate = await page.evaluate(async () => {
  window.__data.clearRouteCache();
  const controller = new AbortController();
  const pending = window.__data.resolveRoute(window.__data.createDemoTrip(), controller.signal);
  setTimeout(() => controller.abort(), 5);
  try {
    await pending;
    return 'resolved';
  } catch (error) {
    return error.name;
  }
});
check.ok(abortedLate === 'AbortError', 'abort: in-flight abort rejects with AbortError', abortedLate);

const store = await page.evaluate(() => {
  const { createTripStore, createDemoTrip, createDefaultTrip } = window.__data;
  const out = {};
  const modes = (s) => s.get().legs.map((leg) => leg.mode + (leg.customVehicle ? '*' : ''));
  const names = (s) => s.get().stops.map((stop) => stop.name);
  const invariant = (s) => s.get().legs.length === Math.max(0, s.get().stops.length - 1);
  const s = createTripStore(createDemoTrip());
  const seen = [];
  const unsubscribe = s.subscribe((trip) => seen.push(trip));
  out.initial = modes(s);
  const before = s.get();
  s.update((draft) => {
    draft.settings.title = 'x';
  });
  out.fresh = s.get() !== before && seen[0] === s.get() && before.settings.title !== 'x';
  s.update((draft) => {
    draft.legs[2].customVehicle = true;
    draft.legs[0].customVehicle = true;
  });
  out.flagOnlyOnCar = modes(s);
  s.update((draft) => {
    draft.stops.push({ id: 'new', name: 'Rome', lng: 12.4964, lat: 41.9028 });
  });
  out.appended = modes(s);
  out.appendedInvariant = invariant(s);
  s.update((draft) => {
    const [moved] = draft.stops.splice(4, 1);
    draft.stops.splice(1, 0, moved);
  });
  out.reorderedNames = names(s);
  out.reordered = modes(s);
  out.reorderedInvariant = invariant(s);
  s.update((draft) => {
    draft.stops = draft.stops.filter((stop) => stop.name !== 'Barcelona');
  });
  out.removedNames = names(s);
  out.removed = modes(s);
  out.removedInvariant = invariant(s);
  s.update((draft) => {
    const leg = draft.legs.find((item) => item.customVehicle);
    leg.mode = 'boat';
  });
  out.clearedFlag = s.get().legs.every((leg) => leg.customVehicle === undefined);
  out.ids = new Set(s.get().legs.map((leg) => leg.id)).size === s.get().legs.length;
  s.update((draft) => {
    draft.stops.length = 1;
  });
  out.single = [s.get().stops.length, s.get().legs.length];
  s.set({ stops: [], legs: [{ id: 'z', mode: 'car' }], settings: createDefaultTrip().settings });
  out.empty = [s.get().stops.length, s.get().legs.length];
  out.notified = seen.length;
  unsubscribe();
  s.update((draft) => {
    draft.settings.title = 'after unsubscribe';
  });
  out.unsubscribed = seen.length === out.notified;

  const swap = createTripStore({
    stops: ['A', 'B', 'C'].map((name, index) => ({ id: name, name, lng: index, lat: index })),
    legs: [{ id: 'l1', mode: 'plane' }, { id: 'l2', mode: 'car', customVehicle: true }],
    settings: createDefaultTrip().settings,
  });
  swap.update((draft) => {
    draft.stops.reverse();
  });
  out.reversed = modes(swap);
  swap.update((draft) => {
    draft.stops.splice(1, 1);
  });
  out.middleRemoved = modes(swap);

  localStorage.setItem('reelroute.trip.v1', JSON.stringify({ stops: [{ id: 'q', name: 'Quito', lng: -78.4678, lat: -0.1807 }, { id: 'r', name: 'Lima', lng: -77.0428, lat: -12.0464 }], legs: [{ id: 'k', mode: 'car', customVehicle: true }], settings: { title: 'Partial', speed: 2 } }));
  const restored = createTripStore();
  out.restored = { title: restored.get().settings.title, speed: restored.get().settings.speed, aspect: restored.get().settings.aspect, carColor: restored.get().settings.carColor, fps: restored.get().settings.fps, stops: restored.get().stops.length, legs: modes(restored), keys: Object.keys(restored.get().settings).length };
  restored.update((draft) => {
    draft.settings.title = 'Persisted';
  });
  out.persisted = JSON.parse(localStorage.getItem('reelroute.trip.v1')).settings.title;
  out.persistedFlag = JSON.parse(localStorage.getItem('reelroute.trip.v1')).legs[0].customVehicle;
  localStorage.setItem('reelroute.trip.v1', '{broken');
  out.corrupt = createTripStore().get().stops.length;
  localStorage.removeItem('reelroute.trip.v1');
  return out;
});
console.log('store', JSON.stringify(store));
check.ok(store.fresh, 'store: update notifies with a fresh object and leaves the old one untouched');
check.ok(JSON.stringify(store.flagOnlyOnCar) === JSON.stringify(['plane', 'train', 'car*', 'boat']), 'store: customVehicle kept on car, dropped elsewhere', store.flagOnlyOnCar);
check.ok(store.appendedInvariant && store.appended[4] === 'plane', 'store: appended leg defaults to plane', store.appended);
check.ok(store.reorderedInvariant && store.reordered.includes('car*') && store.reordered.length === 5, 'store: reorder keeps invariant and custom flag', store.reordered);
check.ok(store.reordered[2] === 'train' && store.reordered[3] === 'car*', 'store: untouched neighbours keep their modes after reorder', store.reordered);
check.ok(store.removedInvariant && store.removed.length === 4 && store.removed.includes('car*'), 'store: removal keeps invariant and custom flag', store.removed);
check.ok(store.clearedFlag, 'store: leaving car mode clears customVehicle');
check.ok(store.ids, 'store: leg ids stay unique');
check.ok(store.single[1] === 0 && store.empty[0] === 0 && store.empty[1] === 0, 'store: zero legs with fewer than two stops', [store.single, store.empty]);
check.ok(store.unsubscribed, 'store: unsubscribe stops notifications');
check.ok(JSON.stringify(store.reversed) === JSON.stringify(['car*', 'plane']), 'store: reversing stops keeps each leg with its pair', store.reversed);
check.ok(store.middleRemoved.length === 1, 'store: middle removal leaves one leg', store.middleRemoved);
check.ok(store.restored.title === 'Partial' && store.restored.speed === 2 && store.restored.aspect === '9:16' && store.restored.carColor === '#d62839' && store.restored.fps === 30 && store.restored.keys === 24, 'store: restore merges missing settings with defaults', store.restored);
check.ok(store.restored.stops === 2 && store.restored.legs[0] === 'car*', 'store: restore keeps stops, legs and custom flag', store.restored);
check.ok(store.persisted === 'Persisted' && store.persistedFlag === true, 'store: writes to localStorage on update');
check.ok(store.corrupt === 0, 'store: corrupt storage falls back to the default trip');

const search = (query) => page.evaluate((q) => window.__data.searchPlaces(q), query);
const lisbon = await search('Lisbon');
console.log('search Lisbon', JSON.stringify(lisbon.slice(0, 2)));
check.ok(lisbon.length > 0 && lisbon.length <= 6 && lisbon[0].countryCode === 'PT' && Math.abs(lisbon[0].lat - 38.7) < 0.5, 'search: Lisbon resolves in Portugal', lisbon[0]);
check.ok(lisbon.every((item) => typeof item.name === 'string' && typeof item.description === 'string' && Number.isFinite(item.lng) && Number.isFinite(item.lat)), 'search: result shape');
const coords = await search('35.6762, 139.6503');
console.log('search coords', JSON.stringify(coords));
check.ok(coords.length >= 1 && coords[0].lat === 35.6762 && coords[0].lng === 139.6503, 'search: raw lat, lng is a direct result', coords[0]);
check.ok(coords.every((item) => item.lat === 35.6762 && item.lng === 139.6503), 'search: coordinate results keep the typed position');
const southWest = await search('-33.8688 -70.6693');
check.ok(southWest[0].lat === -33.8688 && southWest[0].lng === -70.6693, 'search: negative coordinates separated by a space', southWest[0]);
check.ok((await search('   ')).length === 0, 'search: blank query returns nothing');
check.ok((await search('91, 10')).every((item) => item.lat !== 91), 'search: out-of-range latitude is not treated as coordinates');

const beforePhoton = errors.length;
await page.route('**/photon.komoot.io/**', (route) => route.abort());
const fallback = await search('Madrid');
console.log('search fallback', JSON.stringify(fallback.slice(0, 1)));
check.ok(fallback.length > 0 && fallback[0].countryCode === 'ES', 'search: Geoapify fallback when Photon is unreachable', fallback[0]);
const coordsOffline = await search('48.8566, 2.3522');
check.ok(coordsOffline.length === 1 && coordsOffline[0].lat === 48.8566, 'search: coordinates work without reverse lookup', coordsOffline);
await page.unroute('**/photon.komoot.io/**');
const photonNoise = errors.splice(beforePhoton);
check.ok(photonNoise.every((message) => /Failed to load resource/.test(message)), 'only network-level messages from the blocked geocoder', photonNoise);
const searchAbort = await page.evaluate(async () => {
  const controller = new AbortController();
  const pending = window.__data.searchPlaces('Vienna', controller.signal);
  controller.abort();
  try {
    await pending;
    return 'resolved';
  } catch (error) {
    return error.name;
  }
});
check.ok(searchAbort === 'AbortError', 'search: abort rejects with AbortError', searchAbort);

const passed = check.finish(errors);
await browser.close();
process.exit(passed ? 0 : 1);
