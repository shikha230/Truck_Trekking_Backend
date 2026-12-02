const { isPointInPolygon } = require('geolib');
const { traccarPool } = require('../config/db');
const { parseWKT } = require('../utils/distance');

const EXCLUDE_DEVICE_ID = 103; // Test1 ko chhodkar
const HOURS_LOOKBACK = 24 * 30; // 1 month = 720 hours
const SCAN_BATCH_SIZE = 20000;
const DELETE_CHUNK_SIZE = 500;

const toGeolibPolygon = (coordinates) => {
    if (!Array.isArray(coordinates) || coordinates.length < 3) return null;
    return coordinates.map(coord => ({
        latitude: Array.isArray(coord) ? Number(coord[0]) : Number(coord.latitude),
        longitude: Array.isArray(coord) ? Number(coord[1]) : Number(coord.longitude)
    }));
};

const chunkArray = (arr, size = 500) => {
    const chunks = [];
    for (let i = 0; i < arr.length; i += size) {
        chunks.push(arr.slice(i, i + size));
    }
    return chunks;
};

const runOneMonthCleanup = async () => {
    try {
        const geoRes = await traccarPool.query(`SELECT id, name, area FROM tc_geofences`);
        const gpsLimitRow = geoRes.rows.find(g =>
            (g.name || '').toLowerCase().includes('gps limit')
        );

        if (!gpsLimitRow || !gpsLimitRow.area) {
            console.log("⚠️ 'GPS LIMITs' geofence not found.");
            process.exit(1);
        }

        const parsed = parseWKT(gpsLimitRow.area);
        const gpsLimitPolygon = toGeolibPolygon(parsed.coordinates);
        if (!gpsLimitPolygon) {
            console.log("❌ Invalid polygon in 'GPS LIMITs'.");
            process.exit(1);
        }

        let offset = 0;
        let totalScanned = 0;
        const outsideIds = [];
        const outsideSet = new Set();
        const affectedDeviceIds = new Set();

        while (true) {
            const posRes = await traccarPool.query(`
                SELECT id, deviceid, latitude, longitude
                FROM tc_positions
                WHERE devicetime >= NOW() - ($1::int * INTERVAL '1 hour')
                  AND deviceid <> $2
                  AND latitude IS NOT NULL
                  AND longitude IS NOT NULL
                ORDER BY id ASC
                LIMIT $3 OFFSET $4
            `, [HOURS_LOOKBACK, EXCLUDE_DEVICE_ID, SCAN_BATCH_SIZE, offset]);

            if (!posRes.rows.length) break;

            totalScanned += posRes.rows.length;
            for (const row of posRes.rows) {
                const inside = isPointInPolygon(
                    { latitude: Number(row.latitude), longitude: Number(row.longitude) },
                    gpsLimitPolygon
                );
                if (!inside) {
                    outsideIds.push(row.id);
                    outsideSet.add(String(row.id));
                    affectedDeviceIds.add(row.deviceid);
                }
            }

            console.log(`🔎 Scanned ${totalScanned} rows so far... Outside found: ${outsideIds.length}`);
            if (posRes.rows.length < SCAN_BATCH_SIZE) break;
            offset += SCAN_BATCH_SIZE;
        }

        if (!outsideIds.length) {
            console.log("✅ Last 1 month mein Test1 ke alawa koi outside GPS point nahi mila.");
            process.exit(0);
        }

        for (const devId of affectedDeviceIds) {
            const lastValidRes = await traccarPool.query(`
                SELECT id FROM tc_positions
                WHERE deviceid = $1
                ORDER BY devicetime DESC
                LIMIT 30
            `, [devId]);

            const validRow = lastValidRes.rows.find(r => !outsideSet.has(String(r.id)));
            const fallbackPosId = validRow ? validRow.id : null;

            for (const idChunk of chunkArray(outsideIds, DELETE_CHUNK_SIZE)) {
                await traccarPool.query(
                    `UPDATE tc_devices SET positionid = $1 WHERE id = $2 AND positionid = ANY($3::bigint[])`,
                    [fallbackPosId, devId, idChunk]
                );
            }
        }

        let totalDeleted = 0;
        for (const idChunk of chunkArray(outsideIds, DELETE_CHUNK_SIZE)) {
            const delRes = await traccarPool.query(
                `DELETE FROM tc_positions WHERE id = ANY($1::bigint[]) RETURNING id`,
                [idChunk]
            );
            totalDeleted += delRes.rowCount || 0;
        }

        console.log(`🧹 Deleted ${totalDeleted} outside points (excluding deviceId ${EXCLUDE_DEVICE_ID}) for devices: [${[...affectedDeviceIds].join(', ')}]`);
        process.exit(0);
    } catch (err) {
        console.error("❌ Cleanup error:", err.message);
        process.exit(1);
    }
};

runOneMonthCleanup();