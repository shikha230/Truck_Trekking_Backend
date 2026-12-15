const express = require('express');
const {
  tripParseMs,
  parseFlexibleDateTime,
  resolveReportWindow,
  isTripInsideWindow,
  getVehicleCategory,
  parseGeofenceArea,
  resolveTripDestination,
  computeCurrentTrips,
  computeSmartTrips,
  buildFourSheetExcel,
} = require('../services/tripEngineService');

const router = express.Router();

const shortDateHtml = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Trip Time (IST)</title></head>
<body>
<script>
  const pad = (n) => String(n).padStart(2, "0");
  const fmtIst = (d) =>
    d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " +
    pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());

  function getIstNow() {
    const now = new Date();
    const utc = now.getTime() + now.getTimezoneOffset() * 60000;
    return new Date(utc + 5.5 * 3600000);
  }

  const choice = prompt(
    "Select option:\\n" +
    "1 = Start & End Date-Time (IST)\\n" +
    "2 = Monthly (1st 06:00:00 - Next 1st 06:00:00)\\n" +
    "3 = Today Shift (06:00:00 - Next Day 06:00:00)\\n" +
    "4 = Excel Report (Current Month)",
    "1"
  );

  let start = "";
  let end = "";
  let selectedFormat = "json";

  if (choice && choice.trim() === "2") {
    const ist = getIstNow();
    start = fmtIst(new Date(ist.getFullYear(), ist.getMonth(), 1, 6, 0, 0));
    end = fmtIst(new Date(ist.getFullYear(), ist.getMonth() + 1, 1, 6, 0, 0));
  } else if (choice && choice.trim() === "3") {
    const ist = getIstNow();
    const baseDay = ist.getHours() < 6 ? ist.getDate() - 1 : ist.getDate();
    start = fmtIst(new Date(ist.getFullYear(), ist.getMonth(), baseDay, 6, 0, 0));
    end = fmtIst(new Date(ist.getFullYear(), ist.getMonth(), baseDay + 1, 6, 0, 0));
  } else if (choice && choice.trim() === "4") {
    const ist = getIstNow();
    start = fmtIst(new Date(ist.getFullYear(), ist.getMonth(), 1, 6, 0, 0));
    end = fmtIst(new Date(ist.getFullYear(), ist.getMonth() + 1, 1, 6, 0, 0));
    selectedFormat = "xlsx";
  } else if (choice && choice.trim() === "1") {
    start = prompt("Start Date & Time (IST - YYYY-MM-DD HH:mm:ss):", "2026-12-14 06:00:00") || "";
    end = start ? (prompt("End Date & Time (IST - YYYY-MM-DD HH:mm:ss):", "2026-12-15 06:00:00") || "") : "";
  }

  if (start.trim() && end.trim()) {
    const q = new URLSearchParams(window.location.search);
    q.set("startDate", start.trim());
    q.set("endDate", end.trim());
    q.set("format", selectedFormat);
    location.replace(location.pathname + "?" + q.toString());
  }
</script>
</body>
</html>`;

router.get('/trips/report', async (req, res) => {
  try {
    const {
      mode = 'smart',
      deviceId = 'all',
      shiftDate,
      format = 'json',
      boundaryCoords,
      loadingLat,
      loadingLon,
      minDistanceMeters = '300',
      minVDistanceMeters = '500',
      io6LoadDelta = '200',
      io6UnloadDelta = '-200',
      io9LoadDelta = '500',
      io9UnloadDelta = '-500',
    } = req.query;

    const rawStartDate = req.query.startDate || req.query.StartDate;
    const rawEndDate = req.query.endDate || req.query.EndDate;

    const timeParam = req.query.time;
    const rawStartTime =
      req.query.startTime ||
      req.query.StartTime ||
      (Array.isArray(timeParam) ? timeParam[0] : timeParam);
    const rawEndTime =
      req.query.endTime ||
      req.query.EndTime ||
      (Array.isArray(timeParam) ? timeParam[1] : undefined);

    const rawRange = String(req.query.range || req.query.period || '').trim().toLowerCase();
    let autoStartStr = null;
    let autoEndStr = null;

    if ((rawRange === 'monthly' || rawRange === 'today') && (!rawStartDate || !rawEndDate)) {
      const nowIst = new Date(Date.now() + 5.5 * 3600000);
      const y = nowIst.getUTCFullYear();
      const m = nowIst.getUTCMonth();
      const d = nowIst.getUTCDate();
      const h = nowIst.getUTCHours();
      const pad = (n) => String(n).padStart(2, '0');

      if (rawRange === 'monthly') {
        const mStart = new Date(Date.UTC(y, m, 1));
        const mEnd = new Date(Date.UTC(y, m + 1, 1));
        autoStartStr = `${mStart.getUTCFullYear()}-${pad(mStart.getUTCMonth() + 1)}-${pad(mStart.getUTCDate())} 06:00:00`; autoEndStr = `${mEnd.getUTCFullYear()}-${pad(mEnd.getUTCMonth() + 1)}-${pad(mEnd.getUTCDate())} 06:00:00`;
      } else if (rawRange === 'today') {
        const baseDay = h < 6 ? d - 1 : d;
        const tStart = new Date(Date.UTC(y, m, baseDay));
        const tEnd = new Date(Date.UTC(y, m, baseDay + 1));
        autoStartStr = `${tStart.getUTCFullYear()}-${pad(tStart.getUTCMonth() + 1)}-${pad(tStart.getUTCDate())} 06:00:00`; autoEndStr = `${tEnd.getUTCFullYear()}-${pad(tEnd.getUTCMonth() + 1)}-${pad(tEnd.getUTCDate())} 06:00:00`;
      }
    }

    const startDate =
      autoStartStr || parseFlexibleDateTime(rawStartDate, rawStartTime, '00:00:00');
    const endDate =
      autoEndStr || parseFlexibleDateTime(rawEndDate, rawEndTime, '23:59:59');

    if (!shiftDate && (!startDate || !endDate)) {
      const isBrowser = String(req.headers.accept || '').includes('text/html');
      if (isBrowser) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.status(200).send(shortDateHtml);
      }
      return res.status(400).json({
        success: false,
        error: 'startDate and endDate (or shiftDate / range=monthly|today) are required',
        acceptedFormats: [
          'YYYY-MM-DD HH:mm:ss (IST)',
          'startDate=DD/MM/YYYY&startTime=6:00am&endDate=DD/MM/YYYY&endTime=6:pm',
          'range=monthly or range=today',
        ],
      });
    }

    const win = resolveReportWindow({ shiftDate, startDate, endDate });
    const dbReader = req.app.locals.traccarPool || req.app.locals.pool;

    let records = [];
    let geofences = [];
    if (dbReader && typeof dbReader.query === 'function') {
      const fetchStartIso = new Date(win.startMs - 6 * 60 * 60 * 1000).toISOString();
      const fetchEndIso = new Date(win.endMs + 2 * 60 * 60 * 1000).toISOString();

      const params = [fetchStartIso, fetchEndIso];
      let where = `
        WHERE COALESCE(p.fixtime::timestamptz, (p.fixtime::text || '+00')::timestamptz) >= $1::timestamptz
          AND COALESCE(p.fixtime::timestamptz, (p.fixtime::text || '+00')::timestamptz) <= $2::timestamptz `;  if (deviceId && String(deviceId).toLowerCase() !== 'all') { const ids = String(deviceId) .split(',') .map((x) => Number(x.trim())) .filter((n) => !Number.isNaN(n)); if (ids.length) { params.push(ids); where += ` AND (d.id = ANY($${params.length}::int[]) OR LEFT(UPPER(TRIM(d.name)), 1) IN ('E', 'H', 'L'))`;
        }
      }

      const sql = `
        SELECT
          d.name AS vehicle,
          p.fixtime,
          p.latitude,
          p.longitude,
          p.attributes
        FROM tc_positions p
        JOIN tc_devices d ON d.id = p.deviceid
        ${where}
        ORDER BY d.name, p.fixtime ASC;
      `;

      const { rows } = await dbReader.query(sql, params);
      records = rows
        .map((row) => {
          const attrs =
            row.attributes && typeof row.attributes === 'string'
              ? (() => {
                  try {
                    return JSON.parse(row.attributes);
                  } catch {
                    return {};
                  }
                })()
              : row.attributes || {};

          const rawIo6 = attrs.io6 ?? attrs.io_6 ?? row.io6;
          const rawIo9 = attrs.io9 ?? attrs.io_9 ?? row.io9;

          return {
            vehicle: String(row.vehicle || '').trim(),
            timeMs: tripParseMs(row.fixtime),
            latitude: Number(row.latitude),
            longitude: Number(row.longitude),
            io6: rawIo6 !== undefined && rawIo6 !== null && rawIo6 !== '' ? Number(rawIo6) : null,
            io9: rawIo9 !== undefined && rawIo9 !== null && rawIo9 !== '' ? Number(rawIo9) : null,
          };
        })
        .filter(
          (r) =>
            r.vehicle &&
            !Number.isNaN(r.latitude) &&
            !Number.isNaN(r.longitude) &&
            !Number.isNaN(r.timeMs)
        );

      try {
        const gfRes = await dbReader.query('SELECT id, name, area FROM tc_geofences ORDER BY id;');
        geofences = gfRes.rows || [];
      } catch (_) {}
    }

    let rawTrips = [];
    if (String(mode).toLowerCase() === 'current') {
      let parsedBoundary;
      if (boundaryCoords) {
        try {
          parsedBoundary = JSON.parse(boundaryCoords);
        } catch (_) {}
      }
      rawTrips = computeCurrentTrips(records, {
        loadingLat,
        loadingLon,
        minDistanceMeters: Number(minDistanceMeters) || 300,
        boundaryCoords: parsedBoundary,
      });
    } else {
      rawTrips = computeSmartTrips(records, geofences, {
        minDistanceMeters: Number(minDistanceMeters) || 300,
        minVDistanceMeters: Number(minVDistanceMeters) || 500,
        io6LoadDelta: Number(io6LoadDelta) || 200,
        io6UnloadDelta: Number(io6UnloadDelta) || -200,
        io9LoadDelta: Number(io9LoadDelta) || 500,
        io9UnloadDelta: Number(io9UnloadDelta) || -500,
      });
    }
console.log('DEBUG TRIPS:', {
  dbHasTraccarPool: Boolean(req.app.locals.traccarPool),
  recordsCount: records.length,
  sampleRecord: records[0] || null,
  geofencesCount: geofences.length,
});
    const parsedGeofences = (geofences || [])
      .map((g) => {
        const parsed = parseGeofenceArea(g.area);
        return parsed ? { ...parsed, name: String(g.name || '').trim() } : null;
      })
      .filter((g) => g && g.name);

    const ptsByVehicle = new Map();
    for (const r of records) {
      if (!ptsByVehicle.has(r.vehicle)) ptsByVehicle.set(r.vehicle, []);
      ptsByVehicle.get(r.vehicle).push(r);
    }

    const trips = rawTrips
      .filter((t) => isTripInsideWindow(t, win))
      .map((t, idx) => {
        const dest =
          t.destination && t.destination !== 'Not Specified'
            ? t.destination
            : resolveTripDestination(t, parsedGeofences, ptsByVehicle.get(t.vehicle) || []);
        return {
          ...t,
          destination: dest,
          tripNo: idx + 1,
          vehicleCategory: getVehicleCategory(t.vehicle),
        };
      });

    const shiftRecords = records.filter((r) => r.timeMs >= win.startMs && r.timeMs < win.endMs);

    if (String(format).toLowerCase() === 'xlsx') {
      const wb = await buildFourSheetExcel(trips, win, shiftRecords);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="Trip_Report_${new Date().toISOString().slice(0, 10)}.xlsx"`
      );
      await wb.xlsx.write(res);
      return res.end();
    }

    const categorySummary = {
      DUMPER: { vehicles: 0, trips: 0, totalLeadKm: 0 },
      TRUCK: { vehicles: 0, trips: 0, totalLeadKm: 0 },
      EXCAVATOR: { vehicles: 0, trips: 0, totalLeadKm: 0 },
      LOADER: { vehicles: 0, trips: 0, totalLeadKm: 0 },
    };

    const seenVehiclesByCat = {
      DUMPER: new Set(),
      TRUCK: new Set(),
      EXCAVATOR: new Set(),
      LOADER: new Set(),
    };

    for (const r of shiftRecords) {
      const cat = getVehicleCategory(r.vehicle);
      if (seenVehiclesByCat[cat]) seenVehiclesByCat[cat].add(r.vehicle);
    }

    const sumMap = new Map();
    for (const t of trips) {
      const cat = t.vehicleCategory || getVehicleCategory(t.vehicle);
      if (categorySummary[cat]) {
        categorySummary[cat].trips += 1;
        categorySummary[cat].totalLeadKm += Number(((Number(t.pathDistM) || 0) / 1000).toFixed(2));
      }

      if (!sumMap.has(t.vehicle)) {
        sumMap.set(t.vehicle, {
          vehicle: t.vehicle,
          category: cat,
          totalTrips: 0,
          distM: 0,
        });
      }
      const s = sumMap.get(t.vehicle);
      s.totalTrips += 1;
      s.distM += Number(t.pathDistM) || 0;
    }

    for (const cat of Object.keys(categorySummary)) {
      categorySummary[cat].vehicles = seenVehiclesByCat[cat].size;
      categorySummary[cat].totalLeadKm = Number(categorySummary[cat].totalLeadKm.toFixed(2));
    }
    categorySummary.EXCAVATOR.matchedDumperTrips = categorySummary.DUMPER.trips;

    const vehicleSummary = Array.from(sumMap.values()).map((v) => ({
      vehicle: v.vehicle,
      category: v.category,
      totalTrips: v.totalTrips,
      avgLeadKm: v.totalTrips ? Number((v.distM / v.totalTrips / 1000).toFixed(2)) : 0,
    }));

    return res.json({
      success: true,
      mode,
      period: win.period,
      startDate: win.startDate,
      endDate: win.endDate,
      totalRecords: shiftRecords.length,
      totalTrips: trips.length,
      categorySummary,
      vehicleSummary,
      trips,
    });
  } catch (err) {
    console.error('GET /api/trips/report error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;