const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
    MAX_FILE_BYTES,
    MESSAGES,
    sniffContentType,
    validateUploads
} = require("../lib/documentUpload");

const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

const bufferFor = {
    pdf: Buffer.from("%PDF-1.7"),
    jpg: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]),
    webp: Buffer.concat([
        Buffer.from("RIFF"),
        Buffer.from([0, 0, 0, 0]),
        Buffer.from("WEBP")
    ]),
    docx: Buffer.concat([ZIP, Buffer.from("word/document.xml")]),
    xlsx: Buffer.concat([ZIP, Buffer.from("xl/workbook.xml")]),
    doc: Buffer.concat([OLE, Buffer.from("WordDocument", "utf16le")]),
    xls: Buffer.concat([OLE, Buffer.from("Workbook", "utf16le")])
};

test("sniffs the document types the upload form accepts", () => {
    assert.equal(sniffContentType(bufferFor.pdf), "application/pdf");
    assert.equal(sniffContentType(bufferFor.jpg), "image/jpeg");
    assert.equal(sniffContentType(bufferFor.png), "image/png");
    assert.equal(sniffContentType(bufferFor.webp), "image/webp");
    assert.equal(
        sniffContentType(bufferFor.docx),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    assert.equal(
        sniffContentType(bufferFor.xlsx),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    assert.equal(sniffContentType(bufferFor.doc), "application/msword");
    assert.equal(sniffContentType(bufferFor.xls), "application/vnd.ms-excel");
});

test("rejects zips that are not Word or Excel documents", () => {
    assert.equal(
        sniffContentType(Buffer.concat([ZIP, Buffer.from("ppt/slides/slide1.xml")])),
        null
    );
    assert.equal(sniffContentType(Buffer.from("plain text")), null);
    assert.equal(sniffContentType(Buffer.alloc(0)), null);
});

test("accepts files up to 25 MB and rejects anything larger", () => {
    assert.equal(MAX_FILE_BYTES, 25 * 1024 * 1024);

    const accepted = validateUploads([
        {
            documentType: "cv",
            file: {
                originalname: "cv.docx",
                size: MAX_FILE_BYTES,
                buffer: bufferFor.docx
            }
        }
    ]);

    assert.equal(accepted.error, undefined);
    assert.equal(accepted.files[0].contentType,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document");

    const rejected = validateUploads([
        {
            documentType: "cv",
            file: {
                originalname: "cv.pdf",
                size: MAX_FILE_BYTES + 1,
                buffer: bufferFor.pdf
            }
        }
    ]);

    assert.equal(rejected.error, MESSAGES.tooLarge);
});
