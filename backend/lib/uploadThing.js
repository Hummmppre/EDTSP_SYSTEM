// Server-side UploadThing storage. Browser uploads still arrive at our own
// multipart endpoints, so the token never reaches client code and the existing
// access checks stay in front of every file.

const { UTApi, UTFile } = require("uploadthing/server");
const { resolveIntegration } = require("./integrationCredentials");
const { settingsRecord } = require("./settingsVersion");

const TOKEN_ENV = "UPLOADTHING_TOKEN";
const DEFAULT_ACL = "public-read";
const SIGNED_URL_SECONDS = 5 * 60;

// GridFS ids from before the UploadThing migration are 24 hex characters.
// UploadThing file keys look like "<uuid>_<name>", so the two never collide.
function isLegacyFileId(value) {
    return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}

function sameFileId(left, right) {
    if (left == null || right == null) return false;
    if (isLegacyFileId(String(left)) && isLegacyFileId(String(right))) {
        return String(left).toLowerCase() === String(right).toLowerCase();
    }
    return String(left) === String(right);
}

function normalizeFileId(value) {
    return isLegacyFileId(value) ? String(value).toLowerCase() : String(value);
}

function normalizeAcl(value = DEFAULT_ACL) {
    const acl = String(value || DEFAULT_ACL).trim().toLowerCase();
    if (acl === "public") return DEFAULT_ACL;
    if (acl !== DEFAULT_ACL && acl !== "private") {
        throw new Error("UploadThing visibility must be public-read or private.");
    }
    return acl;
}

function assertConfigured(token) {
    if (!token) {
        throw new Error(`${TOKEN_ENV} is not configured.`);
    }
}

// Tests build a storage around a fake API; production passes the real UTApi.
// Methods live on this plain object so they can be stubbed without touching the
// SDK's per-instance class fields.
function createStorage(api, resolveConfig = async () => ({
    token: process.env[TOKEN_ENV],
    acl: process.env.UPLOADTHING_ACL || DEFAULT_ACL
})) {
    const configuration = async () => {
        const config = await resolveConfig();
        assertConfigured(config && config.token);
        if (!config || typeof config.acl !== "string" || !config.acl.trim()) {
            throw new Error("UploadThing visibility is not configured.");
        }
        return { token: config.token, acl: normalizeAcl(config.acl) };
    };
    const forToken = token => typeof api === "function" ? api(token) : api;

    const signedUrl = async key => {
        const { token } = await configuration();
        const signed = await forToken(token).generateSignedURL(key, {
            expiresIn: SIGNED_URL_SECONDS
        });

        return signed && (signed.ufsUrl || signed.url);
    };

    return {

        async upload({ buffer, filename, contentType, metadata = {}, acl }) {
            const configured = await configuration();
            const visibility = acl === undefined ? configured.acl : normalizeAcl(acl);
            const api = forToken(configured.token);

            const clean = Object.fromEntries(
                Object.entries(metadata).filter(
                    ([, value]) => value !== undefined && value !== null
                )
            );

            const file = new UTFile([buffer], filename, { type: contentType });
            const result = await api.uploadFiles(file, {
                // The administrator's explicit setting is passed unchanged.
                // Never promote private uploads or fall back to public access.
                acl: visibility,
                contentDisposition: "inline",
                metadata: clean
            });

            if (result && result.error) {
                throw Object.assign(
                    new Error(result.error.message || "UploadThing upload failed."),
                    { code: result.error.code }
                );
            }

            const data = result && result.data;

            if (!data || !data.key) {
                throw new Error("UploadThing did not return a file key.");
            }

            return {
                key: data.key,
                // Private files must use the authenticated download routes.
                url: visibility === DEFAULT_ACL ? data.ufsUrl || data.url || null : null,
                filename,
                contentType,
                size: buffer.length
            };
        },

        async remove(key) {
            const { token } = await configuration();
            return forToken(token).deleteFiles(key);
        },

        signedUrl,

        async fetchFile(key) {
            const url = await signedUrl(key);

            if (!url) throw new Error("Unable to sign the uploaded file.");

            return fetch(url);
        }
    };
}

const defaultApis = new Map();

function utApi(token) {
    if (!defaultApis.has(token)) defaultApis.set(token, new UTApi({ token }));
    return defaultApis.get(token);
}

function assertUploadsEnabled(settings) {
    if (settings && settings.uploadThingEnabled === false) {
        throw new Error("UploadThing is disabled in System Settings.");
    }
}

async function resolveConfiguredStorage() {
    assertUploadsEnabled(await settingsRecord());
    const resolved = await resolveIntegration("uploadthing");
    if (!resolved.fields.fileAcl?.readable) {
        throw new Error("UploadThing visibility could not be read. Restore its settings or set UPLOADTHING_ACL explicitly.");
    }
    return {
        token: resolved.fields.token && resolved.fields.token.value,
        acl: resolved.fields.fileAcl && resolved.fields.fileAcl.value
    };
}

const storage = createStorage(utApi, resolveConfiguredStorage);

module.exports = {
    TOKEN_ENV,
    DEFAULT_ACL,
    SIGNED_URL_SECONDS,
    normalizeAcl,
    assertUploadsEnabled,
    isLegacyFileId,
    sameFileId,
    normalizeFileId,
    createStorage,
    storage
};
