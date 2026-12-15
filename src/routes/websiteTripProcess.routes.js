const express = require('express');
const {
  isMachineDevice,
  tripFormatIst,
  tripParseIstToMs,
  tripParseMs,
  parseFlexibleDateTime,
  getVehicleCategory,
  parseGeofenceArea,
  resolveTripDestination,
  computeSmartTrips,
} = require('../services/tripEngineService');

const router = express.Router();

router.post('/trips/process', async (req, res) => {
  try {
    const {
      deviceIds = [],
      startDate,
      endDate,
      startTime,
      endTime,
      loadingLat = 22.32115,
      loadingLon = 82.65352,
      boundaryCoords = [],
      minDistanceMeters = 300,
      minVDistanceMeters = 500,
      io6LoadDelta = 200,
      io6UnloadDelta = -200,
      io9LoadDelta = 500,
      io9UnloadDelta = -500,
    } = req.body || {};

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        error: 'startDate and endDate are required.',
      });
    }

    const isAll =
      deviceIds === 'all' ||
      (Array.isArray(deviceIds) && deviceIds.includes('all'));

    const selectedIdSet = new Set(
      Array.isArray(deviceIds)
        ? deviceIds.map((id) => String(id).trim()).filter(Boolean)
        : String(deviceIds || '')
            .split(',')
            .map((id) => id.trim())
            .filter(Boolean)
    );

    if (!isAll && selectedIdSet.size === 0) {
      return res.status(400).json({
        success: false,
        error: 'Please select at least one vehicle.',
      });
    }

    const dbReader = req.app.locals.traccarPool || req.app.locals.pool;

    const devicesRes = await dbReader.query(
      `SELECT id, name, uniqueid FROM tc_devices ORDER BY name ASC`
    );
    const allDevices = devicesRes.rows || [];

    const targetDeviceIds = isAll
      ? allDevices.map((d) => Number(d.id))
      : allDevices
          .filter((d) => selectedIdSet.has(String(d.id)) || isMachineDevice(d.name))
          .map((d) => Number(d.id));

    const selectedVehicleNames = new Set(
      allDevices
        .filter((d) => selectedIdSet.has(String(d.id)))
        .map((d) => String(d.name || '').trim())
    );

    const parsedStart = parseFlexibleDateTime(startDate, startTime, '00:00:00');
    const parsedEnd = parseFlexibleDateTime(endDate, endTime, '23:59:59');
    const startMs = parsedStart ? tripParseIstToMs(parsedStart) : NaN;
    const endMs = parsedEnd ? tripParseIstToMs(parsedEnd) : NaN;

    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      return res.status(400).json({
        success: false,
        error: 'Invalid startDate or endDate format.',
      });
    }

    const posRes = await dbReader.query(
      `SELECT p.deviceid, d.name AS device_name, p.fixtime, p.latitude, p.longitude, p.attributes
       FROM tc_positions p
       INNER JOIN tc_devices d ON d.id = p.deviceid
       WHERE p.deviceid = ANY($1::int[])
         AND COALESCE(p.fixtime::timestamptz, (p.fixtime::text || '+00')::timestamptz) >= $2::timestamptz
         AND COALESCE(p.fixtime::timestamptz, (p.fixtime::text || '+00')::timestamptz) <= $3::timestamptz
       ORDER BY p.deviceid ASC, p.fixtime ASC`,
      [targetDeviceIds, new Date(startMs).toISOString(), new Date(endMs).toISOString()]
    );

    const records = (posRes.rows || []).map((r) => {
      let attrs = {};
      try {
        attrs =
          typeof r.attributes === 'string'
            ? JSON.parse(r.attributes)
            : r.attributes || {};
      } catch {
        attrs = {};
      }
      return {
        deviceId: r.deviceid,
        vehicle: String(r.device_name || '').trim(),
        timeMs: tripParseMs(r.fixtime),
        latitude: Number(r.latitude),
        longitude: Number(r.longitude),
        io6: attrs.io6 !== undefined ? Number(attrs.io6) : null,
        io9: attrs.io9 !== undefined ? Number(attrs.io9) : null,
      };
    });

    let geofences = [];
    try {
      const geoRes = await dbReader.query(`SELECT id, name, area FROM tc_geofences`);
      geofences = geoRes.rows || [];
    } catch {
      geofences = [];
    }

    const parsedBoundary =
      Array.isArray(boundaryCoords) && boundaryCoords.length >= 2
        ? boundaryCoords
        : undefined;

    const allComputedTrips = computeSmartTrips(records, geofences, {
      minDistanceMeters: Number(minDistanceMeters) || 300,
      minVDistanceMeters: Number(minVDistanceMeters) || 500,
      io6LoadDelta: Number(io6LoadDelta) || 200,
      io6UnloadDelta: Number(io6UnloadDelta) || -200,
      io9LoadDelta: Number(io9LoadDelta) || 500,
      io9UnloadDelta: Number(io9UnloadDelta) || -500,
      loadingLat: Number(loadingLat),
      loadingLon: Number(loadingLon),
      boundaryCoords: parsedBoundary,
    });

    const parsedGeofences = (geofences || [])
      .map((g) => {
        const parsed = parseGeofenceArea(g.area);
        return parsed ? { ...parsed, name: String(g.name || '').trim() } : null;
      })
      .filter((g) => g && g.name);

    const ptsByVehicle = new Map();
    for (const r of records) {
      if (!r.vehicle) continue;
      if (!ptsByVehicle.has(r.vehicle)) ptsByVehicle.set(r.vehicle, []);
      ptsByVehicle.get(r.vehicle).push(r);
    }

    const tripsWithDestination = (allComputedTrips || []).map((t) => {
      if (t.destination && t.destination !== 'Not Specified') {
        return t;
      }
      const vPts = ptsByVehicle.get(t.vehicle) || [];
      return {
        ...t,
        destination: resolveTripDestination(t, parsedGeofences, vPts),
      };
    });

    const finalTrips = (
      isAll
        ? tripsWithDestination
        : tripsWithDestination.filter((t) =>
            selectedVehicleNames.has(String(t.vehicle || '').trim())
          )
    ).map((t, idx) => ({
      ...t,
      tripNo: idx + 1,
      vehicleCategory: getVehicleCategory(t.vehicle),
    }));

    const selectedRecordCount = isAll
      ? records.length
      : records.filter((r) => selectedVehicleNames.has(r.vehicle)).length;

    return res.json({
      success: true,
      startDate: tripFormatIst(startMs),
      endDate: tripFormatIst(endMs),
      totalRecords: selectedRecordCount,
      geofencesCount: parsedGeofences.length,
      sampleGeofenceNames: parsedGeofences.map((g) => g.name).slice(0, 10),
      trips: finalTrips,
    });
  } catch (err) {
    console.error('Error in /api/trips/process:', err);
    return res.status(500).json({
      success: false,
      error: err.message || 'Internal server error while processing trips.',
    });
  }
});

module.exports = router;