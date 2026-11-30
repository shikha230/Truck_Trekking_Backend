const { pool, traccarPool } = require('../config/db');
const getDashboardStats = async (req, res) => {
    try {
        // 1. Fetch all vehicles (id/traccar_id + name) to classify Trucks vs Loaders (E/H/P)
        const vehiclesRes = await pool.query(`
            SELECT
                id,
                traccar_id,
                name,
                status
            FROM vehicles
        `);
        const allVehicles = vehiclesRes.rows || [];

        // 2. Get Online device IDs from Traccar (position within last 10 mins)
        let onlineDeviceIdSet = new Set();
        let useFallbackStatus = false;

        try {
            const onlineRes = await traccarPool.query(`
                SELECT DISTINCT deviceid
                FROM tc_positions
                WHERE devicetime >= NOW() - INTERVAL '10 minutes'
            `);
            onlineDeviceIdSet = new Set(
                (onlineRes.rows || []).map((r) => Number(r.deviceid))
            );
        } catch (traccarErr) {
            console.warn("⚠️ Traccar online query fallback:", traccarErr.message);
            useFallbackStatus = true;
        }

        const isLoader = (v) => {
            const name = String(v.name || "").trim().toUpperCase();
            return name.startsWith("E") || name.startsWith("H") || name.startsWith("P");
        };

        const isOnline = (v) => {
            if (!useFallbackStatus) {
                const tid = Number(v.traccar_id ?? v.id);
                return onlineDeviceIdSet.has(tid);
            }
            const st = String(v.status || "").trim().toLowerCase();
            return ["online", "active", "moving", "running"].includes(st);
        };

        // Category splits
        const loaders = allVehicles.filter(isLoader);
        const trucks = allVehicles.filter((v) => !isLoader(v));

        const totalAssets = {
            all: allVehicles.length,
            online: allVehicles.filter(isOnline).length,
        };

        const trucksStats = {
            all: trucks.length,
            online: trucks.filter(isOnline).length,
        };

        const loadersStats = {
            all: loaders.length,
            online: loaders.filter(isOnline).length,
        };

        res.status(200).json({
            totalVehicles: totalAssets.all,
            totalOnline: totalAssets.online,
            totalAssets,
            trucks: trucksStats,
            loaders: loadersStats,
        });
    } catch (err) {
        console.error("Dashboard Stats Error:", err);
        res.status(500).json({ error: err.message });
    }
};

module.exports = { getDashboardStats };