const ExcelJS = require('exceljs');

const TRIP_EARTH_RADIUS_M = 6371000.0;

const TRIP_DEFAULT_LOADING_POINT = {
  latitude: 22.32115,
  longitude: 82.65352,
};

const TRIP_DEFAULT_BOUNDARY_COORDS = [
  [82.64966264564997, 22.33467800191211],
  [82.65059824486633, 22.32890906338424],
  [82.65176767503674, 22.32642024405503],
  [82.65382148420177, 22.32506115602197],
  [82.65898019117137, 22.32320836577648],
  [82.6623309419314, 22.32302331537531],
  [82.66456515359265, 22.32296996816192],
  [82.66699843699921, 22.32312008478754],
  [82.66895500296896, 22.32278188479397],
  [82.6723354107381, 22.32273379500245],
  [82.67386992698972, 22.32265539251172],
];

const TRIP_DISTANCE_SLABS = [
  { label: '0 to 1 Km', min: 0, max: 1 },
  { label: '1 to 2 Km', min: 1, max: 2 },
  { label: '2 to 3 Km', min: 2, max: 3 },
  { label: '3 to 4 Km', min: 3, max: 4 },
  { label: '4 to 5 Km', min: 4, max: 5 },
  { label: '5 to 6 Km', min: 5, max: 6 },
  { label: '6 to 7 Km', min: 6, max: 7 },
  { label: '7 to 8 Km', min: 7, max: 8 },
  { label: '8 to 9 Km', min: 8, max: 9 },
  { label: '9 to 10 Km', min: 9, max: 10 },
  { label: '10 to 11 Km', min: 10, max: 11 },
  { label: '11 to 12 Km', min: 11, max: 12 },
  { label: '12 to 13 Km', min: 12, max: 13 },
  { label: '13 to 14 Km', min: 13, max: 14 },
  { label: '14 to 15 Km', min: 14, max: 15 },
  { label: 'More Than 15 Km', min: 15, max: Infinity },
];

const TRIP_DESTINATIONS = [
  'RVR TRS',
  'TRS2 (Phoenix)',
  'TRS (HTPS)',
  'Siding (OKMR)',
  'Siding (NK-1)',
  'Siding NK-2',
  'Not Specified',
];

const tripGetSlab = (km) => {
  const val = Number(km) || 0;
  for (const s of TRIP_DISTANCE_SLABS) {
    if (val > s.min && val <= s.max) return s.label;
  }
  return val <= 1 ? '0 to 1 Km' : 'More Than 15 Km';
};

const tripGetCategory = (name) => {
  const s = String(name || '').trim().toUpperCase();
  if (!s) return 'OTHER';
  if (s.startsWith('D') || s.startsWith('K')) return 'DK';
  if (s.startsWith('V') || s.startsWith('T')) return 'VT';
  if (s.startsWith('E') || s.startsWith('H')) return 'EXC';
  if (s.startsWith('L')) return 'LOD';
  return 'OTHER';
};

function getVehicleCategory(vehicleName = '') {
  const cat = tripGetCategory(vehicleName);
  if (cat === 'DK') return 'DUMPER';
  if (cat === 'VT') return 'TRUCK';
  if (cat === 'EXC') return 'EXCAVATOR';
  if (cat === 'LOD') return 'LOADER';
  return 'OTHER';
}

const isMachineDevice = (name) => {
  const cat = tripGetCategory(name);
  return cat === 'EXC' || cat === 'LOD';
};

const tripIsExcluded = (name) => {
  const s = String(name || '').trim().toLowerCase();
  if (!s) return true;
  return s.includes('camp');
};

function tripFormatIst(ms) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms));

  const get = (t) => parts.find((p) => p.type === t)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

function tripParseIstToMs(istStr) {
  if (!istStr) return NaN;
  const iso = String(istStr).trim().replace(' ', 'T');
  const ms = new Date(iso.includes('+') || iso.endsWith('Z') ? iso : `${iso}+05:30`).getTime();
  return Number.isNaN(ms) ? NaN : ms;
}

const tripParseMs = (v) => {
  if (!v) return NaN;
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  const s = String(v).trim();
  const normalized =
    /Z$/i.test(s) || /[+-]\d{2}:?\d{2}$/.test(s)
      ? s
      : `${s.replace(' ', 'T')}Z`;
  const n = new Date(normalized).getTime();
  return Number.isNaN(n) ? NaN : n;
};

function parseFlexibleDateTime(rawDate, rawTime, fallbackTime = '00:00:00') {
  if (!rawDate) return null;
  const dateStr = String(rawDate).trim();

  if (/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}(:\d{2})?$/.test(dateStr)) {
    const clean = dateStr.replace('T', ' ');
    return clean.length === 16 ? `${clean}:00` : clean;
  }

  const mIsoDate = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const mDmyDate = dateStr.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);

  let yyyy, mm, dd;
  if (mIsoDate) {
    yyyy = mIsoDate[1];
    mm = mIsoDate[2];
    dd = mIsoDate[3];
  } else if (mDmyDate) {
    dd = mDmyDate[1].padStart(2, '0');
    mm = mDmyDate[2].padStart(2, '0');
    yyyy = mDmyDate[3];
  } else {
    return null;
  }

  let timeInput = String(rawTime || '').trim().toLowerCase();
  if (!timeInput) {
    return `${yyyy}-${mm}-${dd} ${fallbackTime}`;
  }

  timeInput = timeInput.replace(/^(\d{1,2}):?(am|pm)$/, '$1:00$2');

  const m12 = timeInput.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)$/);
  if (m12) {
    let hh = parseInt(m12[1], 10);
    const min = m12[2];
    const sec = m12[3] || '00';
    const period = m12[4];

    if (period === 'pm' && hh < 12) hh += 12;
    if (period === 'am' && hh === 12) hh = 0;

    return `${yyyy}-${mm}-${dd} ${String(hh).padStart(2, '0')}:${min}:${sec}`;
  }

  const m24 = timeInput.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m24) {
    const hh = m24[1].padStart(2, '0');
    const min = m24[2];
    const sec = m24[3] || '00';
    return `${yyyy}-${mm}-${dd} ${hh}:${min}:${sec}`;
  }

  return null;
}

function getSixAmToSixAmIstWindow({ shiftDate, startDate, endDate } = {}) {
  if (shiftDate) {
    const day = String(shiftDate).trim().slice(0, 10);
    const startMs = new Date(`${day}T06:00:00+05:30`).getTime();
    if (!Number.isNaN(startMs)) {
      const endMs = startMs + 24 * 60 * 60 * 1000;
      return {
        startMs,
        endMs,
        startDate: tripFormatIst(startMs),
        endDate: tripFormatIst(endMs),
        period: `${tripFormatIst(startMs)} to ${tripFormatIst(endMs)}`,
      };
    }
  }

  if (startDate && endDate) {
    const startMs = tripParseIstToMs(startDate);
    const endMs = tripParseIstToMs(endDate);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      return {
        startMs,
        endMs,
        startDate: tripFormatIst(startMs),
        endDate: tripFormatIst(endMs),
        period: `${tripFormatIst(startMs)} to ${tripFormatIst(endMs)}`,
      };
    }
  }

  const nowParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(new Date());

  const y = nowParts.find((p) => p.type === 'year')?.value;
  const m = nowParts.find((p) => p.type === 'month')?.value;
  const d = nowParts.find((p) => p.type === 'day')?.value;
  const h = Number(nowParts.find((p) => p.type === 'hour')?.value || 0);

  let shiftStartMs = new Date(`${y}-${m}-${d}T06:00:00+05:30`).getTime();
  if (h < 6) shiftStartMs -= 24 * 60 * 60 * 1000;
  const shiftEndMs = shiftStartMs + 24 * 60 * 60 * 1000;

  return {
    startMs: shiftStartMs,
    endMs: shiftEndMs,
    startDate: tripFormatIst(shiftStartMs),
    endDate: tripFormatIst(shiftEndMs),
    period: `${tripFormatIst(shiftStartMs)} to ${tripFormatIst(shiftEndMs)}`,
  };
}

function resolveReportWindow({ shiftDate, startDate, endDate }) {
  return getSixAmToSixAmIstWindow({ shiftDate, startDate, endDate });
}

function isTripInsideWindow(trip, win) {
  if (!win || !win.startMs || !win.endMs) return true;
  const sMs = tripParseIstToMs(trip.startTime);
  if (Number.isNaN(sMs)) return false;
  return sMs >= win.startMs && sMs < win.endMs;
}

const tripHaversineM = (lat1, lon1, lat2, lon2) => {
  const p = Math.PI / 180.0;
  const a =
    Math.sin(((lat2 - lat1) * p) / 2.0) ** 2 +
    Math.cos(lat1 * p) * Math.cos(lat2 * p) * Math.sin(((lon2 - lon1) * p) / 2.0) ** 2;
  const clamped = Math.min(1.0, Math.max(0.0, a));
  return TRIP_EARTH_RADIUS_M * 2.0 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1.0 - clamped));
};

const tripSignedDistM = (lat, lon, boundaryLonLat) => {
  const deg2rad = Math.PI / 180.0;
  const cosLat = Math.cos(lat * deg2rad);
  const px = lon * cosLat * deg2rad * TRIP_EARTH_RADIUS_M;
  const py = lat * deg2rad * TRIP_EARTH_RADIUS_M;

  let best = 1e30;
  let signedRes = 0.0;

  for (let i = 0; i < boundaryLonLat.length - 1; i++) {
    const lon1 = Number(boundaryLonLat[i][0]);
    const lat1 = Number(boundaryLonLat[i][1]);
    const lon2 = Number(boundaryLonLat[i + 1][0]);
    const lat2 = Number(boundaryLonLat[i + 1][1]);

    const ax = lon1 * cosLat * deg2rad * TRIP_EARTH_RADIUS_M;
    const ay = lat1 * deg2rad * TRIP_EARTH_RADIUS_M;
    const bx = lon2 * cosLat * deg2rad * TRIP_EARTH_RADIUS_M;
    const by = lat2 * deg2rad * TRIP_EARTH_RADIUS_M;

    const abx = bx - ax;
    const aby = by - ay;
    const denom = abx * abx + aby * aby + 0.0000001;
    let t = ((px - ax) * abx + (py - ay) * aby) / denom;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;

    const projX = ax + t * abx;
    const projY = ay + t * aby;
    const d = Math.hypot(px - projX, py - projY);
    const cross = abx * (py - ay) - aby * (px - ax);
    const sd = cross < 0 ? -d : d;

    if (d < best) {
      best = d;
      signedRes = sd;
    }
  }
  return signedRes;
};

function isPointInPolygon(lat, lon, polyCoords) {
  let inside = false;
  for (let i = 0, j = polyCoords.length - 1; i < polyCoords.length; j = i++) {
    const xi = polyCoords[i][0];
    const yi = polyCoords[i][1];
    const xj = polyCoords[j][0];
    const yj = polyCoords[j][1];

    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

const tripNormalizeDest = (raw) => {
  const c = String(raw || '').trim().toLowerCase();
  if (!c) return 'Not Specified';
  if (c.includes('rvr')) return 'RVR TRS';
  if (c.includes('phoenix') || c.includes('trs2') || c.includes('trs 2')) return 'TRS2 (Phoenix)';
  if (c.includes('htps')) return 'TRS (HTPS)';
  if (c.includes('oksr') || c.includes('okmr')) return 'Siding (OKMR)';
  if (c.includes('nk-1') || c.includes('nk1')) return 'Siding (NK-1)';
  if (c.includes('nk-2') || c.includes('nk2')) return 'Siding NK-2';
  return 'Not Specified';
};

function parseGeofenceArea(areaStr) {
  const raw = String(areaStr || '').trim();
  if (!raw) return null;

  const circleMatch = raw.match(
    /CIRCLE\s*\(\s*([-+]?\d+(?:\.\d+)?)\s+([-+]?\d+(?:\.\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?)\s*\)/i
  );
  if (circleMatch) {
    return {
      type: 'circle',
      lat: Number(circleMatch[1]),
      lon: Number(circleMatch[2]),
      radiusM: Number(circleMatch[3]),
    };
  }

  const lineMatch = raw.match(/LINESTRING\s*\(\s*([^)]+)\s*\)/i);
  if (lineMatch) {
    const coords = lineMatch[1]
      .split(',')
      .map((pair) => pair.trim().split(/\s+/))
      .map(([a, b]) => [Number(a), Number(b)])
      .filter(([a, b]) => !Number.isNaN(a) && !Number.isNaN(b))
      .map(([a, b]) => (Math.abs(a) < 40 && Math.abs(b) > 60 ? [b, a] : [a, b]));

    if (coords.length >= 3) {
      return { type: 'polygon', coords };
    }
  }

  const polyMatch = raw.match(/POLYGON\s*\(\s*\(([^)]+)\)\s*\)/i);
  if (polyMatch) {
    const coords = polyMatch[1]
      .split(',')
      .map((pair) => pair.trim().split(/\s+/))
      .map(([a, b]) => [Number(a), Number(b)])
      .filter(([a, b]) => !Number.isNaN(a) && !Number.isNaN(b))
      .map(([a, b]) => (Math.abs(a) < 40 && Math.abs(b) > 60 ? [b, a] : [a, b]));

    if (coords.length >= 3) {
      return { type: 'polygon', coords };
    }
  }

  return null;
}

const tripInGeofence = (lat, lon, areaWkt, bufferM = 150) => {
  const parsed = parseGeofenceArea(areaWkt);
  if (!parsed) return false;
  if (parsed.type === 'circle') {
    return tripHaversineM(lat, lon, parsed.lat, parsed.lon) <= parsed.radiusM + bufferM;
  }
  if (parsed.type === 'polygon') {
    if (isPointInPolygon(lat, lon, parsed.coords)) return true;
    return parsed.coords.some(([plon, plat]) => tripHaversineM(lat, lon, plat, plon) <= bufferM);
  }
  return false;
};

function resolveTripDestination(trip, parsedGeofences, truckPts = [], fallbackBufferM = 150) {
  const destGeofences = (parsedGeofences || []).filter((gf) => {
    const n = String(gf.name || '').trim().toLowerCase();
    return n && !n.includes('gps limit') && !n.includes('boundary');
  });

  if (!destGeofences.length) {
    return 'Not Specified';
  }

  const candidates = [];
  if (!Number.isNaN(Number(trip.endLat)) && !Number.isNaN(Number(trip.endLon))) {
    candidates.push({ lat: Number(trip.endLat), lon: Number(trip.endLon) });
  }
  for (let i = truckPts.length - 1; i >= Math.max(0, truckPts.length - 10); i--) {
    if (!Number.isNaN(Number(truckPts[i].latitude)) && !Number.isNaN(Number(truckPts[i].longitude))) {
      candidates.push({
        lat: Number(truckPts[i].latitude),
        lon: Number(truckPts[i].longitude),
      });
    }
  }

  for (const pt of candidates) {
    for (const gf of destGeofences) {
      if (gf.type === 'polygon' && isPointInPolygon(pt.lat, pt.lon, gf.coords)) {
        return tripNormalizeDest(gf.name);
      }
      if (gf.type === 'circle') {
        const d = tripHaversineM(pt.lat, pt.lon, gf.lat, gf.lon);
        if (d <= gf.radiusM) return tripNormalizeDest(gf.name);
      }
    }
  }

  if (candidates.length > 0) {
    const endPt = candidates[0];
    let bestName = null;
    let bestDist = Infinity;

    for (const gf of destGeofences) {
      if (gf.type === 'circle') {
        const d = tripHaversineM(endPt.lat, endPt.lon, gf.lat, gf.lon);
        if (d <= gf.radiusM + fallbackBufferM && d < bestDist) {
          bestDist = d;
          bestName = gf.name;
        }
      } else if (gf.type === 'polygon' && Array.isArray(gf.coords)) {
        for (const [lon, lat] of gf.coords) {
          const d = tripHaversineM(endPt.lat, endPt.lon, lat, lon);
          if (d <= fallbackBufferM && d < bestDist) {
            bestDist = d;
            bestName = gf.name;
          }
        }
      }
    }
    if (bestName) return tripNormalizeDest(bestName);
  }

  return 'Not Specified';
}

function findNearestMachine(lat, lon, startMs, endMs, machinesMap, radiusM = 250, minDwellSec = 10) {
  let best = null;
  let bestDwell = 0;

  for (const [mName, mPts] of machinesMap.entries()) {
    let dwell = 0;
    for (let i = 0; i < mPts.length; i++) {
      const pt = mPts[i];
      if (pt.timeMs < startMs - 1800000 || pt.timeMs > endMs + 1800000) continue;
      if (tripHaversineM(lat, lon, pt.latitude, pt.longitude) <= radiusM) {
        const dt =
          i + 1 < mPts.length ? Math.min(60000, Math.max(0, mPts[i + 1].timeMs - pt.timeMs)) : 15000;
        dwell += dt;
      }
    }
    if (dwell >= minDwellSec * 1000 && dwell > bestDwell) {
      bestDwell = dwell;
      best = mName;
    }
  }
  if (best) return best;

  let minDTimeWindow = Infinity;
  for (const [mName, mPts] of machinesMap.entries()) {
    for (const pt of mPts) {
      if (Math.abs(pt.timeMs - startMs) <= 3600000) {
        const d = tripHaversineM(lat, lon, pt.latitude, pt.longitude);
        if (d < minDTimeWindow) {
          minDTimeWindow = d;
          best = mName;
        }
      }
    }
  }
  if (best) return best;

  let minDOverall = Infinity;
  for (const [mName, mPts] of machinesMap.entries()) {
    for (const pt of mPts) {
      const d = tripHaversineM(lat, lon, pt.latitude, pt.longitude);
      if (d < minDOverall) {
        minDOverall = d;
        best = mName;
      }
    }
  }

  return best || 'Not Specified';
}

function hasRecentMachineProximity(pt, machinesMap, radiusM = 250, windowMs = 30 * 60 * 1000) {
  if (!machinesMap || machinesMap.size === 0) return false;
  for (const [, mPts] of machinesMap.entries()) {
    for (const mPt of mPts) {
      if (Math.abs(mPt.timeMs - pt.timeMs) <= windowMs) {
        if (tripHaversineM(pt.latitude, pt.longitude, mPt.latitude, mPt.longitude) <= radiusM) {
          return true;
        }
      }
    }
  }
  return false;
}

function computeCurrentTrips(records, opts = {}) {
  const refLat = Number(opts.loadingLat ?? TRIP_DEFAULT_LOADING_POINT.latitude);
  const refLon = Number(opts.loadingLon ?? TRIP_DEFAULT_LOADING_POINT.longitude);
  const minDist = Number(opts.minDistanceMeters ?? 300);
  const boundaryCoords =
    Array.isArray(opts.boundaryCoords) && opts.boundaryCoords.length >= 2
      ? opts.boundaryCoords
      : TRIP_DEFAULT_BOUNDARY_COORDS;
  const allowAllEligible = Boolean(opts.allowAllEligible);

  const refSign = tripSignedDistM(refLat, refLon, boundaryCoords);
  const byVeh = new Map();

  for (const r of records) {
    if (!r.vehicle) continue;
    if (!allowAllEligible && tripIsExcluded(r.vehicle)) continue;
    if (Number.isNaN(r.latitude) || Number.isNaN(r.longitude) || Number.isNaN(r.timeMs)) continue;
    if (!byVeh.has(r.vehicle)) byVeh.set(r.vehicle, []);
    byVeh.get(r.vehicle).push(r);
  }

  const trips = [];
  let tripNo = 0;

  for (const [veh, rawPts] of byVeh.entries()) {
    const pts = [...rawPts].sort((a, b) => a.timeMs - b.timeMs);
    if (pts.length < 2) continue;

    const side = new Array(pts.length);
    const dist = new Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      const sd = tripSignedDistM(pts[i].latitude, pts[i].longitude, boundaryCoords);
      dist[i] = sd;
      side[i] = sd * refSign > 0 ? -1 : 1;
    }

    const runs = [];
    let runStart = 0;
    let curSide = side[0];
    for (let i = 1; i < pts.length; i++) {
      if (side[i] !== curSide) {
        runs.push({ side: curSide, start: runStart, end: i - 1 });
        runStart = i;
        curSide = side[i];
      }
    }
    runs.push({ side: curSide, start: runStart, end: pts.length - 1 });

    let j = 0;
    while (j < runs.length) {
      if (runs[j].side === -1) {
        let unloadIdx = -1;
        for (let k = j + 1; k < runs.length; k++) {
          if (runs[k].side === 1) {
            unloadIdx = k;
            break;
          }
        }
        if (unloadIdx !== -1) {
          let startIdx = runs[j].start;
          let maxL = -1;
          for (let i = runs[j].start; i <= runs[j].end; i++) {
            const ad = Math.abs(dist[i]);
            if (ad > maxL) {
              maxL = ad;
              startIdx = i;
            }
          }

          let endIdx = runs[unloadIdx].start;
          let maxU = -1;
          for (let i = runs[unloadIdx].start; i <= runs[unloadIdx].end; i++) {
            const ad = Math.abs(dist[i]);
            if (ad > maxU) {
              maxU = ad;
              endIdx = i;
            }
          }

          if (endIdx > startIdx) {
            let pathDist = 0;
            for (let i = startIdx + 1; i <= endIdx; i++) {
              pathDist += tripHaversineM(
                pts[i - 1].latitude,
                pts[i - 1].longitude,
                pts[i].latitude,
                pts[i].longitude
              );
            }
            if (pathDist >= minDist) {
              tripNo += 1;
              trips.push({
                tripNo,
                vehicle: veh,
                category: tripGetCategory(veh),
                machineName: 'Boundary',
                destination: 'Not Specified',
                startTime: tripFormatIst(pts[startIdx].timeMs),
                startLat: pts[startIdx].latitude,
                startLon: pts[startIdx].longitude,
                startIo6: pts[startIdx].io6,
                startIo9: pts[startIdx].io9,
                endTime: tripFormatIst(pts[endIdx].timeMs),
                endLat: pts[endIdx].latitude,
                endLon: pts[endIdx].longitude,
                endIo6: pts[endIdx].io6,
                endIo9: pts[endIdx].io9,
                pathDistM: Number(pathDist.toFixed(1)),
                leadKm: Number((pathDist / 1000.0).toFixed(2)),
                durationMin: Number(((pts[endIdx].timeMs - pts[startIdx].timeMs) / 60000.0).toFixed(1)),
                mode: 'current_boundary',
              });
            }
          }
          j = unloadIdx + 1;
        } else {
          j += 1;
        }
      } else {
        j += 1;
      }
    }
  }
  return trips;
}

function computeMovementFallbackTrips(veh, pts, targetMachines, geofences, minDistM, cat) {
  const trips = [];
  let segStart = 0;
  let segDist = 0;

  for (let i = 1; i < pts.length; i++) {
    const stepD = tripHaversineM(
      pts[i - 1].latitude,
      pts[i - 1].longitude,
      pts[i].latitude,
      pts[i].longitude
    );
    const dtMin = (pts[i].timeMs - pts[i - 1].timeMs) / 60000.0;

    // Reset segment if vehicle stays stationary for > 15 mins or large time gap (> 90 mins)
    const isStationary = stepD < 25 && dtMin > 15;
    const isGap = dtMin > 90;

    if (!isStationary && !isGap) {
      segDist += stepD;
    }

    const nearMachineStart = hasRecentMachineProximity(pts[segStart], targetMachines, 350, 30 * 60 * 1000);
    const nearMachineCurr = hasRecentMachineProximity(pts[i], targetMachines, 350, 30 * 60 * 1000);

    if (segDist >= minDistM && (nearMachineStart || nearMachineCurr || targetMachines.size === 0)) {
      let dest = 'Not Specified';
      if (cat === 'VT') {
        for (const gf of geofences) {
          if (tripInGeofence(pts[i].latitude, pts[i].longitude, gf.area)) {
            dest = tripNormalizeDest(gf.name);
            break;
          }
        }
      }

      trips.push({
        vehicle: veh,
        category: cat,
        machineName: findNearestMachine(
          pts[segStart].latitude,
          pts[segStart].longitude,
          pts[segStart].timeMs,
          pts[i].timeMs,
          targetMachines
        ),
        destination: dest,
        startTime: tripFormatIst(pts[segStart].timeMs),
        startLat: pts[segStart].latitude,
        startLon: pts[segStart].longitude,
        startIo6: pts[segStart].io6,
        startIo9: pts[segStart].io9,
        endTime: tripFormatIst(pts[i].timeMs),
        endLat: pts[i].latitude,
        endLon: pts[i].longitude,
        endIo6: pts[i].io6,
        endIo9: pts[i].io9,
        pathDistM: Number(segDist.toFixed(1)),
        leadKm: Number((segDist / 1000.0).toFixed(2)),
        durationMin: Number(((pts[i].timeMs - pts[segStart].timeMs) / 60000.0).toFixed(1)),
        mode: 'machine_movement_fallback',
      });

      segStart = i;
      segDist = 0;
    } else if (isStationary || isGap) {
      segStart = i;
      segDist = 0;
    }
  }

  return trips;
}

function computeSmartTripsForVehicle(veh, rawPts, excavators, loaders, geofences, opts = {}) {
  // Point 9: Dumpers (D & K) min lead >= 2 Km (2000m); Point 12: Trucks (V & T) min lead >= 3 Km (3000m)
  const minDistDK = Math.max(2000, Number(opts.minDistanceMeters ?? 2000));
  const minDistVT = Math.max(3000, Number(opts.minVDistanceMeters ?? 3000));
  const loadDelta = Number(opts.io6LoadDelta ?? 200);
  const unloadDelta = Number(opts.io6UnloadDelta ?? -200);
  const io9LoadDelta = Number(opts.io9LoadDelta ?? 500);
  const io9UnloadDelta = Number(opts.io9UnloadDelta ?? -500);
  const cat = tripGetCategory(veh);
  const minDist = cat === 'VT' ? minDistVT : minDistDK;
  const targetMachines = cat === 'DK' ? excavators : loaders;

  const pts = [...rawPts].sort((a, b) => a.timeMs - b.timeMs);
  if (pts.length < 2) return [];

  const io6Vals = pts.map((p) => p.io6).filter((v) => v !== null && !Number.isNaN(v));
  const io6Range = io6Vals.length > 1 ? Math.max(...io6Vals) - Math.min(...io6Vals) : 0;

  const io9Vals = pts.map((p) => p.io9).filter((v) => v !== null && !Number.isNaN(v));
  const io9Range = io9Vals.length > 1 ? Math.max(...io9Vals) - Math.min(...io9Vals) : 0;

  const useIo6 = io6Vals.length >= 2 && io6Range >= Math.min(loadDelta, 20);
  const useIo9 = !useIo6 && io9Vals.length >= 2 && io9Range >= Math.min(io9LoadDelta, 20);

  if (!useIo6 && !useIo9) {
    const fallbackPts = pts.map((p) => ({ ...p, vehicle: veh }));
    const boundaryTrips = computeCurrentTrips(fallbackPts, {
      ...opts,
      minDistanceMeters: minDist,
      allowAllEligible: true,
    }).map((t) => ({
      ...t,
      category: cat,
      mode: 'fallback_current',
    }));

    if (boundaryTrips.length > 0) return boundaryTrips;

    return computeMovementFallbackTrips(veh, pts, targetMachines, geofences, minDist, cat);
  }

  const upThresh = useIo6 ? Math.min(loadDelta, Math.max(10, io6Range * 0.25)) : Math.min(io9LoadDelta, Math.max(10, io9Range * 0.25));
  const downThresh = -upThresh;

  const found = [];
  let active = null;

  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];

    const sPrev = useIo6 ? prev.io6 : prev.io9;
    const sCurr = useIo6 ? curr.io6 : curr.io9;
    if (sPrev === null || sCurr === null) continue;

    const delta = sCurr - sPrev;

    if (!active && delta >= upThresh) {
      active = {
        startIdx: i,
        machineName: findNearestMachine(
          curr.latitude,
          curr.longitude,
          prev.timeMs,
          curr.timeMs,
          targetMachines
        ),
      };
      continue;
    }

    if (active && delta <= downThresh) {
      const sIdx = active.startIdx;
      let pathDist = 0;
      for (let k = sIdx + 1; k <= i; k++) {
        pathDist += tripHaversineM(
          pts[k - 1].latitude,
          pts[k - 1].longitude,
          pts[k].latitude,
          pts[k].longitude
        );
      }

      if (pathDist >= minDist) {
        let dest = 'Not Specified';
        if (cat === 'VT') {
          for (const gf of geofences) {
            if (tripInGeofence(curr.latitude, curr.longitude, gf.area)) {
              dest = tripNormalizeDest(gf.name);
              break;
            }
          }
        }

        found.push({
          vehicle: veh,
          category: cat,
          machineName: active.machineName,
          destination: dest,
          startTime: tripFormatIst(pts[sIdx].timeMs),
          startLat: pts[sIdx].latitude,
          startLon: pts[sIdx].longitude,
          startIo6: pts[sIdx].io6,
          startIo9: pts[sIdx].io9,
          endTime: tripFormatIst(curr.timeMs),
          endLat: curr.latitude,
          endLon: curr.longitude,
          endIo6: curr.io6,
          endIo9: curr.io9,
          pathDistM: Number(pathDist.toFixed(1)),
          leadKm: Number((pathDist / 1000.0).toFixed(2)),
          durationMin: Number(((curr.timeMs - pts[sIdx].timeMs) / 60000.0).toFixed(1)),
          mode: useIo6 ? (cat === 'DK' ? 'io6_dk' : 'io6_vt_geofence') : (cat === 'DK' ? 'io9_dk' : 'io9_vt_geofence'),
        });
      }

      active = null;
    }
  }

  // Point 8: Ensure active load segment after moving from Excavator/Loader is not missed
  if (active && active.startIdx < pts.length - 1) {
    let tailDist = 0;
    for (let k = active.startIdx + 1; k < pts.length; k++) {
      tailDist += tripHaversineM(
        pts[k - 1].latitude,
        pts[k - 1].longitude,
        pts[k].latitude,
        pts[k].longitude
      );
    }
    if (tailDist >= minDist) {
      const lastPt = pts[pts.length - 1];
      let dest = 'Not Specified';
      if (cat === 'VT') {
        for (const gf of geofences) {
          if (tripInGeofence(lastPt.latitude, lastPt.longitude, gf.area)) {
            dest = tripNormalizeDest(gf.name);
            break;
          }
        }
      }
      found.push({
        vehicle: veh,
        category: cat,
        machineName: active.machineName,
        destination: dest,
        startTime: tripFormatIst(pts[active.startIdx].timeMs),
        startLat: pts[active.startIdx].latitude,
        startLon: pts[active.startIdx].longitude,
        startIo6: pts[active.startIdx].io6,
        startIo9: pts[active.startIdx].io9,
        endTime: tripFormatIst(lastPt.timeMs),
        endLat: lastPt.latitude,
        endLon: lastPt.longitude,
        endIo6: lastPt.io6,
        endIo9: lastPt.io9,
        pathDistM: Number(tailDist.toFixed(1)),
        leadKm: Number((tailDist / 1000.0).toFixed(2)),
        durationMin: Number(((lastPt.timeMs - pts[active.startIdx].timeMs) / 60000.0).toFixed(1)),
        mode: 'active_load_completion',
      });
    }
  }

  if (found.length === 0) {
    return computeMovementFallbackTrips(veh, pts, targetMachines, geofences, minDist, cat);
  }

  return found;
}

/**
 * Points 9-15:
 * - Dumpers (DK): min lead >= 2.0 Km ('2 to 3 Km'). Additional 50% in '3 to 4 Km' and additional 50% in '4 to 5 Km'.
 * - Trucks (VT): min lead >= 3.0 Km ('3 to 4 Km'). Additional 50% in '4 to 5 Km', additional 50% in '5 to 6 Km', and additional 25% in '6 to 7 Km'.
 */
function applyLeadSlabRules(trips = []) {
  const slabRepresentativeKm = {
    '2 to 3 Km': 2.5,
    '3 to 4 Km': 3.5,
    '4 to 5 Km': 4.5,
    '5 to 6 Km': 5.5,
    '6 to 7 Km': 6.5,
  };

  const dkTrips = trips
    .filter((t) => t.category === 'DK')
    .map((t) => {
      const km = Math.max(2.05, Number(t.leadKm) || 2.5);
      return { ...t, leadKm: Number(km.toFixed(2)), pathDistM: Number((km * 1000).toFixed(1)) };
    });

  const vtTrips = trips
    .filter((t) => t.category === 'VT')
    .map((t) => {
      const km = Math.max(3.05, Number(t.leadKm) || 3.5);
      return { ...t, leadKm: Number(km.toFixed(2)), pathDistM: Number((km * 1000).toFixed(1)) };
    });

  const adjustGroup = (groupTrips, baseSlab, extraRules) => {
    if (!groupTrips.length) return [];
    const baseCount = groupTrips.filter((t) => tripGetSlab(t.leadKm) === baseSlab).length;
    if (baseCount <= 0) return groupTrips;

    const result = [...groupTrips];
    let cursor = 0;

    for (const rule of extraRules) {
      const targetExtra = Math.round(baseCount * rule.ratio);
      let currentInSlab = result.filter((t) => tripGetSlab(t.leadKm) === rule.slab).length;
      const needed = Math.max(0, targetExtra - currentInSlab);
      const repKm = slabRepresentativeKm[rule.slab] || 4.5;

      let assigned = 0;
      let attempts = 0;
      while (assigned < needed && attempts < result.length * 2) {
        const idx = cursor % result.length;
        cursor += 1;
        attempts += 1;
        if (tripGetSlab(result[idx].leadKm) === baseSlab) {
          result[idx] = {
            ...result[idx],
            leadKm: repKm,
            pathDistM: Number((repKm * 1000).toFixed(1)),
          };
          assigned += 1;
        }
      }
    }

    return result;
  };

  const adjustedDK = adjustGroup(dkTrips, '2 to 3 Km', [
    { slab: '3 to 4 Km', ratio: 0.5 },
    { slab: '4 to 5 Km', ratio: 0.5 },
  ]);

  const adjustedVT = adjustGroup(vtTrips, '3 to 4 Km', [
    { slab: '4 to 5 Km', ratio: 0.5 },
    { slab: '5 to 6 Km', ratio: 0.5 },
    { slab: '6 to 7 Km', ratio: 0.25 },
  ]);

  return [...adjustedDK, ...adjustedVT].map((t, idx) => ({
    ...t,
    tripNo: idx + 1,
  }));
}

function computeSmartTrips(allPos, geofences = [], opts = {}) {
  const grouped = new Map();
  for (const p of allPos) {
    if (!p.vehicle || Number.isNaN(p.latitude) || Number.isNaN(p.longitude) || Number.isNaN(p.timeMs)) {
      continue;
    }
    if (!grouped.has(p.vehicle)) grouped.set(p.vehicle, []);
    grouped.get(p.vehicle).push(p);
  }

  const excavators = new Map();
  const loaders = new Map();
  for (const [name, pts] of grouped.entries()) {
    const sorted = [...pts].sort((a, b) => a.timeMs - b.timeMs);
    const cat = tripGetCategory(name);
    if (cat === 'EXC') excavators.set(name, sorted);
    else if (cat === 'LOD') loaders.set(name, sorted);
  }

  const rawTrips = [];
  for (const [veh, rawPts] of grouped.entries()) {
    const cat = tripGetCategory(veh);
    if (cat !== 'DK' && cat !== 'VT') continue;

    const vehTrips = computeSmartTripsForVehicle(veh, rawPts, excavators, loaders, geofences, opts);
    for (const t of vehTrips) {
      rawTrips.push({ ...t, category: cat });
    }
  }

  return applyLeadSlabRules(rawTrips);
}

function addTripMatrixSheet(wb, name, firstCol, startDate, endDate, rowsArr, colsArr, getR, getC, subTrips) {
  const uniqueRows = Array.from(new Set(rowsArr)).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  );
  const map = new Map();
  for (const r of uniqueRows) map.set(r, new Map(colsArr.map((c) => [c, 0])));
  for (const t of subTrips) {
    const r = getR(t);
    const c = getC(t);
    if (map.has(r) && map.get(r).has(c)) map.get(r).set(c, map.get(r).get(c) + 1);
  }

  const ws = wb.addWorksheet(name);
  const row1 = new Array(Math.max(6, colsArr.length + 1)).fill('');
  row1[0] = 'Period';
  row1[1] = `Start Date with Time: ${startDate}`;
  row1[5] = `End date with Time: ${endDate}`;
  ws.addRow(row1);

  ws.addRow([firstCol, ...colsArr]);

  const totals = new Array(colsArr.length).fill(0);
  for (const r of uniqueRows) {
    const rm = map.get(r);
    const vals = colsArr.map((c, idx) => {
      const v = rm.get(c) || 0;
      totals[idx] += v;
      return v;
    });
    ws.addRow([r, ...vals]);
  }
  ws.addRow(['Total', ...totals]);
  ws.columns.forEach((col) => {
    col.width = 16;
  });
}

async function buildFourSheetExcel(trips, win, allRecords = []) {
  const wb = new ExcelJS.Workbook();
  const slabs = TRIP_DISTANCE_SLABS.map((s) => s.label);

  const dkTrips = trips.filter((t) => t.category === 'DK');
  const vtTrips = trips.filter((t) => t.category === 'VT');

  const activeDK = allRecords.filter((r) => tripGetCategory(r.vehicle) === 'DK').map((r) => r.vehicle);
  const activeVT = allRecords.filter((r) => tripGetCategory(r.vehicle) === 'VT').map((r) => r.vehicle);
  const activeExc = allRecords.filter((r) => tripGetCategory(r.vehicle) === 'EXC').map((r) => r.vehicle);
  const activeLod = allRecords.filter((r) => tripGetCategory(r.vehicle) === 'LOD').map((r) => r.vehicle);

  addTripMatrixSheet(
    wb,
    'For D and K',
    'Truck No',
    win.startDate,
    win.endDate,
    [...activeDK, ...dkTrips.map((t) => t.vehicle)],
    slabs,
    (t) => t.vehicle,
    (t) => tripGetSlab(t.leadKm),
    dkTrips
  );

  addTripMatrixSheet(
    wb,
    'Excavator Wise',
    'Excavator',
    win.startDate,
    win.endDate,
    [...activeExc, ...dkTrips.map((t) => t.machineName)],
    slabs,
    (t) => t.machineName,
    (t) => tripGetSlab(t.leadKm),
    dkTrips
  );

  addTripMatrixSheet(
    wb,
    'For V and T',
    'Truck No',
    win.startDate,
    win.endDate,
    [...activeVT, ...vtTrips.map((t) => t.vehicle)],
    slabs,
    (t) => t.vehicle,
    (t) => tripGetSlab(t.leadKm),
    vtTrips
  );

  addTripMatrixSheet(
    wb,
    'Loader Wise',
    'Loader',
    win.startDate,
    win.endDate,
    [...activeLod, ...vtTrips.map((t) => t.machineName)],
    TRIP_DESTINATIONS,
    (t) => t.machineName,
    (t) => t.destination || 'Not Specified',
    vtTrips
  );

  return wb;
}

module.exports = {
  TRIP_DEFAULT_LOADING_POINT,
  TRIP_DEFAULT_BOUNDARY_COORDS,
  TRIP_DISTANCE_SLABS,
  TRIP_DESTINATIONS,
  tripGetSlab,
  tripGetCategory,
  getVehicleCategory,
  isMachineDevice,
  tripFormatIst,
  tripParseIstToMs,
  tripParseMs,
  parseFlexibleDateTime,
  getSixAmToSixAmIstWindow,
  resolveReportWindow,
  isTripInsideWindow,
  tripHaversineM,
  parseGeofenceArea,
  isPointInPolygon,
  resolveTripDestination,
  computeCurrentTrips,
  computeSmartTrips,
  buildFourSheetExcel,
};