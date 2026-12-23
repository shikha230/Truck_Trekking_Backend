const { pool, traccarPool } = require('../config/db');
const { isPointInPolygon } = require('geolib');
const { calculateDistance, getGeofenceCenter, parseWKT } = require('../utils/distance'); // Aapki distance.js file
const extractVoltage = (attrs = {}) => {
    const rawVolt =
        attrs.power ??
        attrs.battery ??
        attrs.voltage ??
        attrs.extPower ??
        attrs.io66 ??
        attrs.adc2 ??
        null;

    if (rawVolt === null || rawVolt === undefined || rawVolt === '') return null;
    const num = Number(rawVolt);
    if (Number.isNaN(num)) return null;

    const volts = num > 100 ? num / 1000 : num;
    return Number(volts.toFixed(1));
};

const formatInput1 = (attrs = {}) => {
    const raw = attrs.in1 ?? attrs.input1 ?? attrs.input_1 ?? attrs.io1 ?? null;
    if (raw === null || raw === undefined || raw === '') return 'No';
    if (typeof raw === 'boolean') return raw ? 'Yes' : 'No';
    const str = String(raw).trim().toLowerCase();
    if (str === 'true' || str === 'yes' || str === '1' || str === 'on') return 'Yes';
    if (str === 'false' || str === 'no' || str === '0' || str === 'off') return 'No';
    return String(raw);
};

const extractIo6 = (attrs = {}) => {
    const raw = attrs.io6 ?? attrs.io06 ?? attrs.adc3 ?? null;
    if (raw === null || raw === undefined || raw === '') return 0;
    const num = Number(raw);
    return Number.isNaN(num) ? 0 : num;
};
const isInsideGpsLimits = (lat, lng, geofenceRows) => {
    const gpsLimitZone = geofenceRows.find(g => 
        (g.name || '').toLowerCase().includes('gps limit')
    );

    // Agar GPS LIMITs geofence exist nahi karta toh allow karein
    if (!gpsLimitZone || !gpsLimitZone.area) return true;

    const { coordinates } = parseWKT(gpsLimitZone.area);
    if (!coordinates || coordinates.length < 3) return true;

    // parseWKT returns [lat, lng] pairs -> convert to { latitude, longitude } for geolib
    const polygonPoints = coordinates.map(coord => ({
        latitude: Array.isArray(coord) ? coord[0] : coord.latitude,
        longitude: Array.isArray(coord) ? coord[1] : coord.longitude
    }));

    return isPointInPolygon({ latitude: Number(lat), longitude: Number(lng) }, polygonPoints);
};
// const getLiveVehicles = async (req, res) => {
//     try {
//         const ourVehicles = await pool.query(`
//             SELECT v.name, v.traccar_id, v.imei as vehicle_imei, s.current_state, s.last_update
//             FROM vehicles v
//             LEFT JOIN vehicle_status s ON v.traccar_id = s.vehicle_id
//             WHERE v.type = 'truck'
//         `);

//         if (ourVehicles.rows.length === 0) return res.json([]);

//         const ids = ourVehicles.rows.map(v => v.traccar_id);
//         const traccarData = await traccarPool.query(`
//             SELECT d.id as traccar_id, d.uniqueid as traccar_imei, d.lastupdate as device_last_update,
//                    p.latitude, p.longitude, p.speed, p.address, p.attributes
//             FROM tc_devices d
//             LEFT JOIN tc_positions p ON p.id = d.positionid
//             WHERE d.id = ANY($1)
//         `, [ids]);

//         const geofences = await traccarPool.query(`SELECT id, name, area FROM tc_geofences`);
//         const loadingGeofence = geofences.rows.find(g => g.name.toLowerCase().includes('loading'));
//         const unloadingGeofence = geofences.rows.find(g => g.name.toLowerCase().includes('unloading'));

//         const loadingCenter = loadingGeofence ? getGeofenceCenter(loadingGeofence.area) : null;
//         const unloadingCenter = unloadingGeofence ? getGeofenceCenter(unloadingGeofence.area) : null;

//         const finalData = ourVehicles.rows.map(v => {
//             const gps = traccarData.rows.find(g => Number(g.traccar_id) === Number(v.traccar_id));

//             let distToLoading = 'N/A';
//             let distToUnloading = 'N/A';
//             let ignition = false;
//             let bodyStatus = 'Down';
//             let voltageVal = null;
//             let batteryFuelVal = 'N/A';
//             let io6Val = 0;
//             let io9Val = 0;
//             let input1Val = 'No';
//             let attrs = {};

//             if (gps) {
//                 try {
//                     attrs = typeof gps.attributes === 'string' ? JSON.parse(gps.attributes) : (gps.attributes || {});
//                 } catch (e) {
//                     attrs = {};
//                 }

//                 ignition = attrs.ignition === true || attrs.ignition === 'true' || attrs.ignition === 1;

//                 if (attrs.io68 === 1 || attrs.io68 === '1' || attrs.body === 'up' || attrs.tipping === true) {
//                     bodyStatus = 'Up';
//                 } else {
//                     bodyStatus = 'Down';
//                 }

//                 io6Val = extractIo6(attrs);

//                 if (attrs.io9 !== undefined) {
//                     io9Val = Number(attrs.io9);
//                 } else if (attrs.adc1 !== undefined) {
//                     io9Val = Number(attrs.adc1);
//                 }

//                 input1Val = formatInput1(attrs);
//                 voltageVal = extractVoltage(attrs);

//                 if (voltageVal !== null) {
//                     batteryFuelVal = `${voltageVal.toFixed(1)} V`;
//                 } else if (attrs.batteryLevel !== undefined) {
//                     batteryFuelVal = `${attrs.batteryLevel}%`;
//                 } else if (attrs.fuel !== undefined) {
//                     batteryFuelVal = `${attrs.fuel}%`;
//                 }

//                 if (gps.latitude && gps.longitude) {
//                     if (loadingCenter) {
//                         const m = calculateDistance(gps.latitude, gps.longitude, loadingCenter.latitude, loadingCenter.longitude);
//                         distToLoading = (m / 1000).toFixed(2) + ' km';
//                     }
//                     if (unloadingCenter) {
//                         const m = calculateDistance(gps.latitude, gps.longitude, unloadingCenter.latitude, unloadingCenter.longitude);
//                         distToUnloading = (m / 1000).toFixed(2) + ' km';
//                     }
//                 }
//             }

//             const finalImei = v.vehicle_imei || (gps ? gps.traccar_imei : null) || String(v.traccar_id);
//             const lastUpdate = v.last_update || (gps ? gps.device_last_update : null);

//             return {
//                 ...v,
//                 imei: finalImei,
//                 lastUpdate,
//                 latitude: gps ? gps.latitude : null,
//                 longitude: gps ? gps.longitude : null,
//                 speed: gps ? Number(gps.speed || 0) : 0,
//                 address: gps ? gps.address : 'Location updating...',
//                 ignition,
//                 bodyStatus,
//                 io6: io6Val,
//                 io9: io9Val,
//                 input1: input1Val,
//                 in1: input1Val,
//                 voltage: voltageVal,
//                 batteryFuel: batteryFuelVal,
//                 distToLoading,
//                 distToUnloading
//             };
//         });

//         res.status(200).json(finalData);
//     } catch (err) {
//         console.error("Error in getLiveVehicles:", err);
//         res.status(500).json({ error: err.message });
//     }
// };


// const getLiveVehicles = async (req, res) => {
//     try {
//         const ourVehicles = await pool.query(`
//             SELECT v.name, v.traccar_id, v.imei as vehicle_imei, s.current_state, s.last_update
//             FROM vehicles v
//             LEFT JOIN vehicle_status s ON v.traccar_id = s.vehicle_id
//             WHERE v.type = 'truck'
//         `);

//         if (ourVehicles.rows.length === 0) return res.json([]);

//         const ids = ourVehicles.rows.map(v => v.traccar_id);
//         const traccarData = await traccarPool.query(`
//             SELECT d.id as traccar_id, d.uniqueid as traccar_imei, d.lastupdate as device_last_update,
//                    p.latitude, p.longitude, p.speed, p.address, p.attributes
//             FROM tc_devices d
//             LEFT JOIN tc_positions p ON p.id = d.positionid
//             WHERE d.id = ANY($1)
//         `, [ids]);

//         const geofences = await traccarPool.query(`SELECT id, name, area FROM tc_geofences`);

//         // Exclude "GPS LIMITs" when finding loading/unloading centers
//         const loadingGeofence = geofences.rows.find(g => {
//             const n = g.name.toLowerCase();
//             return n.includes('loading') && !n.includes('unloading') && !n.includes('gps limit');
//         });
//         const unloadingGeofence = geofences.rows.find(g => g.name.toLowerCase().includes('unloading'));

//         const loadingCenter = loadingGeofence ? getGeofenceCenter(loadingGeofence.area) : null;
//         const unloadingCenter = unloadingGeofence ? getGeofenceCenter(unloadingGeofence.area) : null;

//         const finalData = ourVehicles.rows
//             .filter(v => {
//                 const gps = traccarData.rows.find(g => Number(g.traccar_id) === Number(v.traccar_id));
//                 if (!gps || !gps.latitude || !gps.longitude) return false;
                
//                 // 🔑 Client Rule: Only include trucks currently inside "GPS LIMITs" boundary
//                 return isInsideGpsLimits(gps.latitude, gps.longitude, geofences.rows);
//             })
//             .map(v => {
//                 const gps = traccarData.rows.find(g => Number(g.traccar_id) === Number(v.traccar_id));

//                 let distToLoading = 'N/A';
//                 let distToUnloading = 'N/A';
//                 let ignition = false;
//                 let bodyStatus = 'Down';
//                 let voltageVal = null;
//                 let batteryFuelVal = 'N/A';
//                 let io6Val = 0;
//                 let io9Val = 0;
//                 let input1Val = 'No';
//                 let attrs = {};

//                 if (gps) {
//                     try {
//                         attrs = typeof gps.attributes === 'string' ? JSON.parse(gps.attributes) : (gps.attributes || {});
//                     } catch (e) {
//                         attrs = {};
//                     }

//                     ignition = attrs.ignition === true || attrs.ignition === 'true' || attrs.ignition === 1;

//                     if (attrs.io68 === 1 || attrs.io68 === '1' || attrs.body === 'up' || attrs.tipping === true) {
//                         bodyStatus = 'Up';
//                     } else {
//                         bodyStatus = 'Down';
//                     }

//                     io6Val = extractIo6(attrs);

//                     if (attrs.io9 !== undefined) {
//                         io9Val = Number(attrs.io9);
//                     } else if (attrs.adc1 !== undefined) {
//                         io9Val = Number(attrs.adc1);
//                     }

//                     input1Val = formatInput1(attrs);
//                     voltageVal = extractVoltage(attrs);

//                     if (voltageVal !== null) {
//                         batteryFuelVal = `${voltageVal.toFixed(1)} V`;
//                     } else if (attrs.batteryLevel !== undefined) {
//                         batteryFuelVal = `${attrs.batteryLevel}%`;
//                     } else if (attrs.fuel !== undefined) {
//                         batteryFuelVal = `${attrs.fuel}%`;
//                     }

//                     if (gps.latitude && gps.longitude) {
//                         if (loadingCenter) {
//                             const m = calculateDistance(gps.latitude, gps.longitude, loadingCenter.latitude, loadingCenter.longitude);
//                             distToLoading = (m / 1000).toFixed(2) + ' km';
//                         }
//                         if (unloadingCenter) {
//                             const m = calculateDistance(gps.latitude, gps.longitude, unloadingCenter.latitude, unloadingCenter.longitude);
//                             distToUnloading = (m / 1000).toFixed(2) + ' km';
//                         }
//                     }
//                 }

//                 const finalImei = v.vehicle_imei || (gps ? gps.traccar_imei : null) || String(v.traccar_id);
//                 const lastUpdate = v.last_update || (gps ? gps.device_last_update : null);

//                 return {
//                     ...v,
//                     imei: finalImei,
//                     lastUpdate,
//                     latitude: gps ? gps.latitude : null,
//                     longitude: gps ? gps.longitude : null,
//                     speed: gps ? Number(gps.speed || 0) : 0,
//                     address: gps ? gps.address : 'Location updating...',
//                     ignition,
//                     bodyStatus,
//                     io6: io6Val,
//                     io9: io9Val,
//                     input1: input1Val,
//                     in1: input1Val,
//                     voltage: voltageVal,
//                     batteryFuel: batteryFuelVal,
//                     distToLoading,
//                     distToUnloading
//                 };
//             });

//         res.status(200).json(finalData);
//     } catch (err) {
//         console.error("Error in getLiveVehicles:", err);
//         res.status(500).json({ error: err.message });
//     }
// };

const LIVE_CACHE_TTL_MS = 4000; // 4 seconds cache
const GEOFENCE_CACHE_TTL_MS = 60000; // 60 seconds cache

let liveCache = {
    data: null,
    expiresAt: 0,
    inFlight: null,
};

let geofenceCache = {
    rows: null,
    loadingCenter: null,
    unloadingCenter: null,
    expiresAt: 0,
};

const getCachedGeofences = async () => {
    const now = Date.now();
    if (geofenceCache.rows && now < geofenceCache.expiresAt) {
        return geofenceCache;
    }

    const geofences = await traccarPool.query(`SELECT id, name, area FROM tc_geofences`);

    const loadingGeofence = geofences.rows.find(g => {
        const n = (g.name || '').toLowerCase();
        return n.includes('loading') && !n.includes('unloading') && !n.includes('gps limit');
    });
    const unloadingGeofence = geofences.rows.find(g => (g.name || '').toLowerCase().includes('unloading'));

    geofenceCache = {
        rows: geofences.rows,
        loadingCenter: loadingGeofence ? getGeofenceCenter(loadingGeofence.area) : null,
        unloadingCenter: unloadingGeofence ? getGeofenceCenter(unloadingGeofence.area) : null,
        expiresAt: now + GEOFENCE_CACHE_TTL_MS,
    };

    return geofenceCache;
};

const computeLiveVehicles = async () => {
    const ourVehicles = await pool.query(`
        SELECT v.id, v.name, v.traccar_id, v.type, v.imei as vehicle_imei, s.current_state, s.last_update
        FROM vehicles v
        LEFT JOIN vehicle_status s ON v.traccar_id = s.vehicle_id
        ORDER BY v.id ASC
    `);

    if (ourVehicles.rows.length === 0) return [];

    const ids = ourVehicles.rows.map(v => v.traccar_id).filter(Boolean);

    const [traccarData, gfCache] = await Promise.all([
        ids.length > 0
            ? traccarPool.query(`
                SELECT d.id as traccar_id, d.name as traccar_name, d.uniqueid as traccar_imei,
                       d.status as traccar_status, d.lastupdate as device_last_update,
                       p.id as position_id, p.protocol, p.devicetime, p.fixtime, p.valid,
                       p.latitude, p.longitude, p.altitude, p.speed, p.course, p.address, p.attributes
                FROM tc_devices d
                LEFT JOIN tc_positions p ON p.id = d.positionid
                WHERE d.id = ANY($1)
            `, [ids])
            : Promise.resolve({ rows: [] }),
        getCachedGeofences(),
    ]);

    const gpsMap = new Map();
    for (const row of traccarData.rows) {
        gpsMap.set(Number(row.traccar_id), row);
    }

    const { rows: geofenceRows, loadingCenter, unloadingCenter } = gfCache;

    return ourVehicles.rows.map(v => {
        const gps = gpsMap.get(Number(v.traccar_id));

        let distToLoading = 'N/A';
        let distToUnloading = 'N/A';
        let ignition = false;
        let bodyStatus = 'Down';
        let voltageVal = null;
        let batteryFuelVal = 'N/A';
        let io6Val = 0;
        let io9Val = 0;
        let input1Val = 'No';
        let attrs = {};

        if (gps) {
            try {
                attrs = typeof gps.attributes === 'string' ? JSON.parse(gps.attributes) : (gps.attributes || {});
            } catch (e) {
                attrs = {};
            }

            ignition = attrs.ignition === true || attrs.ignition === 'true' || attrs.ignition === 1;

            if (attrs.io68 === 1 || attrs.io68 === '1' || attrs.body === 'up' || attrs.tipping === true) {
                bodyStatus = 'Up';
            } else {
                bodyStatus = 'Down';
            }

            io6Val = extractIo6(attrs);

            if (attrs.io9 !== undefined) {
                io9Val = Number(attrs.io9);
            } else if (attrs.adc1 !== undefined) {
                io9Val = Number(attrs.adc1);
            }

            input1Val = formatInput1(attrs);
            voltageVal = extractVoltage(attrs);

            if (voltageVal !== null) {
                batteryFuelVal = `${voltageVal.toFixed(1)} V`;
            } else if (attrs.batteryLevel !== undefined) {
                batteryFuelVal = `${attrs.batteryLevel}%`;
            } else if (attrs.fuel !== undefined) {
                batteryFuelVal = `${attrs.fuel}%`;
            }

            if (gps.latitude != null && gps.longitude != null) {
                if (loadingCenter) {
                    const m = calculateDistance(gps.latitude, gps.longitude, loadingCenter.latitude, loadingCenter.longitude);
                    distToLoading = (m / 1000).toFixed(2) + ' km';
                }
                if (unloadingCenter) {
                    const m = calculateDistance(gps.latitude, gps.longitude, unloadingCenter.latitude, unloadingCenter.longitude);
                    distToUnloading = (m / 1000).toFixed(2) + ' km';
                }
            }
        }

        const finalImei = v.vehicle_imei || (gps ? gps.traccar_imei : null) || String(v.traccar_id);
        const lastUpdate = v.last_update || (gps ? gps.device_last_update : null);
        const insideGpsLimit =
            gps && gps.latitude != null && gps.longitude != null
                ? isInsideGpsLimits(gps.latitude, gps.longitude, geofenceRows)
                : false;

        return {
            ...v,
            imei: finalImei,
            lastUpdate,
            traccarStatus: gps ? gps.traccar_status : null,
            protocol: gps ? gps.protocol : null,
            deviceTime: gps ? gps.devicetime : null,
            fixTime: gps ? gps.fixtime : null,
            valid: gps ? gps.valid : null,
            latitude: gps ? gps.latitude : null,
            longitude: gps ? gps.longitude : null,
            altitude: gps ? gps.altitude : null,
            speed: gps ? Number(gps.speed || 0) : 0,
            course: gps ? gps.course : null,
            address: gps ? gps.address : 'Location updating...',
            ignition,
            bodyStatus,
            io6: io6Val,
            io9: io9Val,
            input1: input1Val,
            in1: input1Val,
            voltage: voltageVal,
            batteryFuel: batteryFuelVal,
            distToLoading,
            distToUnloading,
            insideGpsLimit,
            attributes: attrs, // Traccar se aane wale saare attributes yahan bhi milenge
        };
    });
};
/**
 * Helper: Devices starting with E or H are loading machines (stationary)
 * and must display ONLY "Ignition On" or "Ignition Off".
 */
const applyLoadingMachineRule = (vehicle) => {
    if (!vehicle || typeof vehicle !== "object") return vehicle;

    const identifier = String(
        vehicle.name ||
        vehicle.vehicleNumber ||
        vehicle.vehicle_number ||
        vehicle.deviceName ||
        vehicle.uniqueId ||
        ""
    )
        .trim()
        .toUpperCase();

    const isLoadingMachine =
        identifier.startsWith("E") || identifier.startsWith("H");

    if (!isLoadingMachine) {
        return {
            ...vehicle,
            isLoadingMachine: false,
        };
    }

    // Safely resolve ignition boolean from top-level or nested attributes
    const rawIgnition =
        vehicle.ignition ??
        vehicle.ignitionStatus ??
        vehicle.attributes?.ignition ??
        vehicle.telemetry?.ignition;

    const isIgnitionOn =
        rawIgnition === true ||
        rawIgnition === 1 ||
        String(rawIgnition).toLowerCase() === "true" ||
        String(rawIgnition).toLowerCase() === "on" ||
        String(rawIgnition) === "1";

    const ignitionLabel = isIgnitionOn ? "Ignition On" : "Ignition Off";

    return {
        ...vehicle,
        isLoadingMachine: true,
        ignition: isIgnitionOn,
        speed: 0,
        status: ignitionLabel,
        displayStatus: ignitionLabel,
        vehicleStatus: ignitionLabel,
    };
};

const formatLivePayload = (rawData) => {
    // Case 1: computeLiveVehicles() returns a direct array of vehicles
    if (Array.isArray(rawData)) {
        return rawData.map(applyLoadingMachineRule);
    }

    // Case 2: computeLiveVehicles() returns an object like { vehicles: [...], ... } or { data: [...] }
    if (rawData && typeof rawData === "object") {
        const updated = { ...rawData };

        if (Array.isArray(updated.vehicles)) {
            updated.vehicles = updated.vehicles.map(applyLoadingMachineRule);
        }
        if (Array.isArray(updated.data)) {
            updated.data = updated.data.map(applyLoadingMachineRule);
        }
        if (Array.isArray(updated.rows)) {
            updated.rows = updated.rows.map(applyLoadingMachineRule);
        }

        return updated;
    }

    return rawData;
};
const getLiveVehicles = async (req, res) => {
    try {
        const now = Date.now();
        const limitParam = req.query?.limit;
        const parsedLimit = limitParam !== undefined ? Number(limitParam) : null;
        const hasValidLimit =
            parsedLimit !== null && Number.isInteger(parsedLimit) && parsedLimit >= 0;

        const formatResponse = (payload) => {
            const list = Array.isArray(payload)
                ? payload
                : Array.isArray(payload?.vehicles)
                ? payload.vehicles
                : [];

            const vehicles = hasValidLimit ? list.slice(0, parsedLimit) : list;

            return {
                success: true,
                totalLength: list.length,
                count: vehicles.length,
                vehicles,
            };
        };

        if (liveCache.data && now < liveCache.expiresAt) {
            return res.status(200).json(formatResponse(liveCache.data));
        }

        if (!liveCache.inFlight) {
            liveCache.inFlight = computeLiveVehicles()
                .then((rawData) => {
                    const formattedData = formatLivePayload(rawData);
                    liveCache.data = formattedData;
                    liveCache.expiresAt = Date.now() + LIVE_CACHE_TTL_MS;
                    return formattedData;
                })
                .finally(() => {
                    liveCache.inFlight = null;
                });
        }

        const finalData = await liveCache.inFlight;
        return res.status(200).json(formatResponse(finalData));
    } catch (err) {
        console.error("Error in getLiveVehicles:", err);
        return res.status(500).json({
            success: false,
            totalLength: 0,
            count: 0,
            vehicles: [],
            error: err.message,
        });
    }
};

// 2. Fetch All Registered Vehicles
const getAllVehicles = async (req, res) => {
    try {
        // 1. Fetch vehicles from local database
        const result = await pool.query(`
            SELECT v.id, v.name, v.traccar_id, v.type, v.imei as vehicle_imei, s.current_state, s.last_update 
            FROM vehicles v
            LEFT JOIN vehicle_status s ON v.traccar_id = s.vehicle_id
            ORDER BY v.id ASC
        `);

        if (result.rows.length === 0) return res.json([]);
        const ids = result.rows.map(v => v.traccar_id).filter(Boolean);

        // 2. Fetch IMEI (uniqueid) from Traccar database using traccar_ids
        let traccarData = { rows: [] };
        if (ids.length > 0) {
            traccarData = await traccarPool.query(`
                SELECT id as traccar_id, uniqueid as traccar_imei 
                FROM tc_devices 
                WHERE id = ANY($1)
            `, [ids]);
        }

        // 3. Map IMEI properly to each vehicle
        const finalData = result.rows.map(v => {
            const gps = traccarData.rows.find(g => Number(g.traccar_id) === Number(v.traccar_id));
            const finalImei = v.vehicle_imei || (gps ? gps.traccar_imei : null) || String(v.traccar_id);

            return {
                ...v,
                imei: finalImei
            };
        });

        res.status(200).json(finalData);
    } catch (err) {
        console.error("Error in getAllVehicles:", err);
        res.status(500).json({ error: err.message });
    }
};

// 3. Register New Vehicle
const registerVehicle = async (req, res) => {
    const { name, traccar_id, type, imei } = req.body;

    if (!name || !traccar_id || !type) {
        return res.status(400).json({ error: "Name, Traccar ID, and Type are required" });
    }

    try {
        const result = await pool.query(
            "INSERT INTO vehicles (name, traccar_id, type, imei) VALUES ($1, $2, $3, $4) RETURNING *",
            [name, traccar_id, type.toLowerCase(), imei]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ error: "Database error: " + err.message });
    }
};

// 4. Update Vehicle
const updateVehicle = async (req, res) => {
    const { id } = req.params;
    const { name, traccar_id, type, imei } = req.body;

    if (!name || !traccar_id || !type) {
        return res.status(400).json({ error: "Name, Traccar ID, and Type are required" });
    }

    try {
        const result = await pool.query(
            "UPDATE vehicles SET name = $1, traccar_id = $2, type = $3, imei = $4 WHERE id = $5 RETURNING *",
            [name, traccar_id, type.toLowerCase(), imei, id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Vehicle not found" });
        }

        res.status(200).json(result.rows[0]);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ error: "Database error: " + err.message });
    }
};

// 5. Delete Vehicle
const deleteVehicle = async (req, res) => {
    const { id } = req.params;

    try {
        // Optional: cleanup associated vehicle status
        await pool.query(
            "DELETE FROM vehicle_status WHERE vehicle_id IN (SELECT traccar_id FROM vehicles WHERE id = $1)",
            [id]
        );

        const result = await pool.query("DELETE FROM vehicles WHERE id = $1 RETURNING *", [id]);

        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Vehicle not found" });
        }

        res.status(200).json({ message: "Vehicle deleted successfully" });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ error: "Database error: " + err.message });
    }
};

module.exports = {
    getLiveVehicles,
    getAllVehicles,
    registerVehicle,
    updateVehicle,
    deleteVehicle
};