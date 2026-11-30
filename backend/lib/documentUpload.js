// Uploads for the documents attached to a training application. New files go
// to UploadThing; the GridFS helpers remain only so files stored before the
// migration can still be opened and removed. Everything about limits, accepted
// types and header handling lives here so the controllers stay about decisions.

const mongoose = require("mongoose");
const multer = require("multer");
const { Readable } = require("node:stream");
const { storage, isLegacyFileId, normalizeFileId } = require("./uploadThing");

const BUCKET_NAME = "applicationDocuments";

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_APPLICATION_BYTES = 50 * 1024 * 1024;
const MAX_FILES_PER_DOCUMENT = 10;

const DOCUMENTS = [
    { type: "cv", label: "Curriculum Vitae" },
    { type: "valid_id", label: "Valid ID" }
];

const DOCUMENT_LABELS = DOCUMENTS.reduce((map, document) => {
    map[document.type] = document.label;
    return map;
}, {});

const REQUIRED_DOCUMENT_TYPES = DOCUMENTS.map(document => document.type);

// The multipart fields use the form's camelCase names; storage uses snake_case.
const FIELD_TO_TYPE = {
    cv: "cv",
    validId: "valid_id"
};

// The browser label only claims a type. These byte signatures are the truth,
// so a renamed .docx can never masquerade as a PDF.
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46];
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];
const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

const SIGNATURES = [
    { contentType: "application/pdf", bytes: PDF_SIGNATURE },
    { contentType: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
    { contentType: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47] },
    {
        contentType: "image/webp",
        bytes: [0x52, 0x49, 0x46, 0x46],
        verify: buffer => buffer.slice(8, 12).toString("ascii") === "WEBP"
    }
];

const MESSAGES = {
    empty: "That file is empty. Please choose another.",
    tooLarge: "Each file must be 25 MB or smaller.",
    tooLargeTogether: "These documents are too large together. Keep the total under 50 MB.",
    wrongType:
        "That file is not a PDF, Word, Excel or image file. Please check the file and try again.",
    tooManyFiles: "You can attach up to 10 files per document.",
    unreadable: "Unable to read the uploaded documents. Please try again.",
    missing: "Attach your Curriculum Vitae and Valid ID before submitting.",
    decided: "This application has already been decided, so its documents can no longer be changed.",
    unavailable: "That file is no longer available. Please contact the training office."
};

function documentsBucket() {
    return new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
        bucketName: BUCKET_NAME
    });
}

function startsWith(buffer, bytes) {
    return bytes.every((byte, index) => buffer[index] === byte);
}

function containsText(buffer, text) {
    return buffer.includes(Buffer.from(text, "latin1")) ||
        buffer.includes(Buffer.from(text, "utf16le"));
}

// Word and Excel files are either OOXML (a zip whose entry names sit in the
// clear) or the older binary OLE format, whose stream names are UTF-16LE.
function officeContentType(buffer) {
    if (startsWith(buffer, ZIP_SIGNATURE)) {
        if (containsText(buffer, "word/document.xml")) {
            return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        }

        if (containsText(buffer, "xl/workbook.xml")) {
            return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        }

        return null;
    }

    if (startsWith(buffer, OLE_SIGNATURE)) {
        if (containsText(buffer, "WordDocument")) return "application/msword";
        if (containsText(buffer, "Workbook") || containsText(buffer, "Book")) {
            return "application/vnd.ms-excel";
        }
    }

    return null;
}

function sniffContentType(buffer) {
    if (!buffer || buffer.length < 4) return null;

    const match = SIGNATURES.find(signature =>
        startsWith(buffer, signature.bytes) &&
        (!signature.verify || signature.verify(buffer))
    );

    return (match && match.contentType) || officeContentType(buffer);
}

// Keep the trainee's own filename for display, minus anything that could
// break a header or a path.
function safeFilename(name) {
    const base = String(name || "document")
        .split(/[\\/]/)
        .pop()
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .replace(/["\\]/g, "")
        .trim();

    return (base || "document").slice(0, 180);
}

function contentDisposition(filename) {
    const ascii = filename.replace(/[^\x20-\x7e]/g, "_");
    const encoded = encodeURIComponent(filename);

    return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

async function storeUploadedFile({
    buffer,
    filename,
    contentType,
    userId,
    applicationId,
    documentType
}) {
    return storage.upload({
        buffer,
        filename,
        contentType,
        metadata: {
            source: "application-document",
            userId: userId ? String(userId) : undefined,
            applicationId: applicationId ? String(applicationId) : undefined,
            documentType,
            originalName: filename
        }
    });
}

async function deleteUploadedFile(fileId) {
    if (!fileId) return;

    if (!isLegacyFileId(String(fileId))) {
        try {
            await storage.remove(String(fileId));
        } catch (error) {
            console.error("Delete UploadThing document error:", error);
        }
        return;
    }

    try {
        await documentsBucket().delete(new mongoose.Types.ObjectId(String(fileId)));
    } catch (error) {
        // A missing blob is already the state we want.
        const alreadyGone =
            Boolean(error) &&
            (/FileNotFound/i.test(error.name || "") ||
                /File not found/i.test(error.message || ""));

        if (!alreadyGone) {
            console.error("Delete document error:", error);
        }
    }
}

async function deleteUploadedFiles(fileIds) {
    await Promise.all((fileIds || []).filter(Boolean).map(deleteUploadedFile));
}

function findDocumentFile(fileId) {
    return documentsBucket()
        .find({ _id: new mongoose.Types.ObjectId(String(fileId)) })
        .next();
}

// Accepts the raw multipart entries and returns either a validation message
// or the files that may be uploaded to UploadThing.
function validateUploads(entries) {
    const accepted = [];
    let total = 0;

    for (const entry of entries) {
        const file = entry && entry.file;

        if (!file || !file.size || !file.buffer || !file.buffer.length) {
            return { error: MESSAGES.empty };
        }

        if (file.size > MAX_FILE_BYTES) {
            return { error: MESSAGES.tooLarge };
        }

        const contentType = sniffContentType(file.buffer);

        if (!contentType) {
            return { error: MESSAGES.wrongType };
        }

        total += file.size;

        accepted.push({
            documentType: entry.documentType,
            filename: safeFilename(file.originalname),
            contentType,
            size: file.size,
            buffer: file.buffer
        });
    }

    if (total > MAX_APPLICATION_BYTES) {
        return { error: MESSAGES.tooLargeTogether };
    }

    return { files: accepted };
}

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: MAX_FILE_BYTES,
        files: MAX_FILES_PER_DOCUMENT * REQUIRED_DOCUMENT_TYPES.length
    }
});

function sendUploadError(res, error) {
    if (error && error.code === "LIMIT_FILE_SIZE") {
        return res.status(400).json({ success: false, message: MESSAGES.tooLarge });
    }

    if (
        error &&
        (error.code === "LIMIT_FILE_COUNT" || error.code === "LIMIT_UNEXPECTED_FILE")
    ) {
        return res.status(400).json({ success: false, message: MESSAGES.tooManyFiles });
    }

    console.error("Document upload error:", error);

    return res.status(400).json({ success: false, message: MESSAGES.unreadable });
}

// Submit carries the whole application plus both documents in one request.
function receiveApplicationDocuments(req, res, next) {
    upload.fields([
        { name: "cv", maxCount: MAX_FILES_PER_DOCUMENT },
        { name: "validId", maxCount: MAX_FILES_PER_DOCUMENT }
    ])(req, res, error => {
        if (error) return sendUploadError(res, error);
        return next();
    });
}

// Replacing or adding one document on an application that already exists.
function receiveSingleDocument(req, res, next) {
    upload.single("file")(req, res, error => {
        if (error) return sendUploadError(res, error);
        return next();
    });
}

// The optional file attached when an admin assigns an assessment.
function receiveAssessmentAttachment(req, res, next) {
    upload.single("attachment")(req, res, error => {
        if (error) return sendUploadError(res, error);
        return next();
    });
}

function collectApplicationFiles(files) {
    const entries = [];

    Object.entries(FIELD_TO_TYPE).forEach(([field, documentType]) => {
        const received = (files && files[field]) || [];

        received.forEach(file => entries.push({ documentType, file }));
    });

    return entries;
}

async function streamDocumentFile(res, file) {
    if (!isLegacyFileId(String(file.fileId))) {
        const response = await storage.fetchFile(String(file.fileId));

        if (response.status === 404 || response.status === 410) {
            return res.status(404).json({ success: false, message: MESSAGES.unavailable });
        }

        if (!response.ok || !response.body) {
            throw new Error(`UploadThing download failed with ${response.status}.`);
        }

        const filename = safeFilename(file.filename);

        res.setHeader(
            "Content-Type",
            file.contentType || response.headers.get("content-type") || "application/octet-stream"
        );
        res.setHeader("Content-Length", String(file.size || 0));
        res.setHeader("Content-Disposition", contentDisposition(filename));
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-store");

        const stream = Readable.fromWeb(response.body);

        stream.on("error", error => {
            console.error("Document stream error:", error);

            if (res.headersSent) {
                res.end();
                return;
            }

            res.status(500).json({
                success: false,
                message: MESSAGES.unavailable
            });
        });

        stream.pipe(res);
        return undefined;
    }

    const stored = await findDocumentFile(file.fileId);

    if (!stored) {
        return res.status(404).json({ success: false, message: MESSAGES.unavailable });
    }

    const filename = safeFilename(file.filename || stored.filename);

    res.setHeader(
        "Content-Type",
        file.contentType || stored.contentType || "application/octet-stream"
    );
    res.setHeader("Content-Length", String(file.size || stored.length || 0));
    res.setHeader("Content-Disposition", contentDisposition(filename));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");

    const stream = documentsBucket().openDownloadStream(
        new mongoose.Types.ObjectId(String(file.fileId))
    );

    stream.on("error", error => {
        console.error("Document stream error:", error);

        if (res.headersSent) {
            res.end();
            return;
        }

        res.status(500).json({
            success: false,
            message: MESSAGES.unavailable
        });
    });

    stream.pipe(res);

    return undefined;
}

module.exports = {
    BUCKET_NAME,
    DOCUMENTS,
    DOCUMENT_LABELS,
    REQUIRED_DOCUMENT_TYPES,
    FIELD_TO_TYPE,
    MAX_FILE_BYTES,
    MAX_APPLICATION_BYTES,
    MAX_FILES_PER_DOCUMENT,
    MESSAGES,
    documentsBucket,
    sniffContentType,
    safeFilename,
    storeUploadedFile,
    deleteUploadedFile,
    deleteUploadedFiles,
    findDocumentFile,
    validateUploads,
    receiveApplicationDocuments,
    receiveSingleDocument,
    receiveAssessmentAttachment,
    collectApplicationFiles,
    streamDocumentFile
};
