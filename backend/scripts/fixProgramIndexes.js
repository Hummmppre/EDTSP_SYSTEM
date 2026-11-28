require("dotenv").config();
const mongoose = require("mongoose");
const connectDB = require("../config/db");

// The programs collection previously carried a unique code_1 index. The current
// Program schema has no code field, so every new program stores code: undefined
// and collides with the existing document under that index. Remove it, then
// recreate only the indexes the current schema declares.
const STALE_INDEXES = ["code_1"];

async function fixProgramIndexes() {
    await connectDB();

    const collection = mongoose.connection.collection("programs");
    const existing = new Set((await collection.indexes()).map(index => index.name));

    const dropped = [];

    for (const name of STALE_INDEXES) {
        if (!existing.has(name)) continue;

        await collection.dropIndex(name);
        dropped.push(name);
        console.log(`Dropped stale index: ${name}`);
    }

    const Program = require("../models/Program");

    await Program.syncIndexes();

    console.log(
        dropped.length
            ? `Removed ${dropped.length} stale index(es).`
            : "No stale program indexes found."
    );
    console.log("Program indexes are in sync with the schema.");

    await mongoose.connection.close();
}

fixProgramIndexes().catch(async error => {
    console.error("Fix program indexes failed:", error.message);
    await mongoose.connection.close();
    process.exit(1);
});
