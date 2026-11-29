const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Program = require("../models/Program");
const Batch = require("../models/Batch");
const realtime = require("../lib/realtime");
const { createProgram } = require("../controllers/programController");

test("program creation invalidates only after all requested writes succeed", async t => {
    const events = [];
    t.mock.method(realtime, "notifyProgramCreated", () => events.push("signal"));
    t.mock.method(Program, "exists", async () => false);
    t.mock.method(Program.db, "transaction", callback => callback({}));
    t.mock.method(Program, "create", async input => {
        events.push("program");
        return Array.isArray(input) ? [{ _id: "program-id" }] : { _id: "program-id" };
    });
    t.mock.method(Batch, "create", async ([{ label }]) => {
        events.push("batch");
        if (label === "Duplicate") throw Object.assign(new Error(), { code: 11000 });
        return [{ _id: "batch-id", label, slotCapacity: 5, filledCount: 0 }];
    });
    t.mock.method(Program, "deleteOne", async () => events.push("rollback"));
    const create = body => createProgram({ body, user: { id: "admin-id" } }, {
        status(code) { this.code = code; return this; },
        json() { events.push(this.code); return this; }
    });

    const body = { name: "New program", description: "Training", fee: 0 };
    const firstBatch = { label: "Batch 1", slotCapacity: 5 };
    await create(body);
    assert.deepEqual(events.splice(0), ["program", "signal", 201]);
    await create({ ...body, firstBatch });
    assert.deepEqual(events.splice(0), ["program", "batch", "signal", 201]);
    await create({ ...body, firstBatch: { ...firstBatch, label: "Duplicate" } });
    assert.deepEqual(events.splice(0), ["program", "batch", 409]);
});

const browserScript = fs.readFileSync(path.join(__dirname, "../../frontend/js/realtime.js"), "utf8");

function browser(socket) {
    const handlers = {};
    const window = { addEventListener(event, handler) { handlers[event] = handler; } };
    if (socket) window.io = () => socket;
    vm.runInNewContext(browserScript, { window, localStorage: { getItem: () => "token" } });
    return { subscribe: window.EDTSPRealtime.onProgramOptionsInvalidated, focus: handlers.focus };
}

test("program invalidation uses the shared socket, reconnect and offline focus", () => {
    const handlers = {};
    const socket = { connected: true, on(event, handler) { handlers[event] = handler; } };
    const { subscribe, focus } = browser(socket);
    let refreshes = 0;
    const unsubscribe = subscribe(() => refreshes++);
    handlers["program:created"]();
    focus();
    assert.equal(refreshes, 1);
    socket.connected = false;
    focus();
    assert.equal(refreshes, 2);
    socket.connected = true;
    handlers.connect();
    assert.equal(refreshes, 3);
    unsubscribe();
    handlers["program:created"]();
    assert.equal(refreshes, 3);
});

test("program options fall back to focus without a Socket.IO client", () => {
    const { subscribe, focus } = browser();
    let refreshes = 0;
    subscribe(() => refreshes++);
    focus();
    assert.equal(refreshes, 1);
});
