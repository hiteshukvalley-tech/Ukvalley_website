import mammoth from "mammoth";

// Word resumes for the panel's on-page viewer (as GrowthValley's services/resumePreview.js).
// Browsers show PDFs themselves but not Word files, so a .docx is turned into plain HTML here
// (text, headings, lists, tables, pictures). The panel shows it in a sandboxed frame (no
// scripts), and links are kept only when they are web / mail / phone links, so a crafted file
// can't run anything. The old .doc format (before 2007) can't be read; those still have to be
// downloaded.

const isDocx = (b: Uint8Array) => b?.length > 4 && b[0] === 0x50 && b[1] === 0x4b; // a .docx is a ZIP file
const isDoc = (b: Uint8Array) => b?.length > 4 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

const SAFE_LINK = /^(https?:|mailto:|tel:|#)/i;

/** Keeps web / mail / phone links and inline pictures only. */
export const cleanLinks = (html: string) =>
  html.replace(/\s(href|src)="([^"]*)"/gi, (whole, attr: string, value: string) => {
    const v = value.replace(/&amp;/g, "&").trim();
    if (attr.toLowerCase() === "src") return /^data:image\/(png|jpe?g|gif|bmp|webp);base64,/i.test(v) ? whole : "";
    return SAFE_LINK.test(v) ? whole : "";
  });

export class ResumePreviewError extends Error {
  readonly status = 415;
}

/** { html } of a Word (.docx) resume; a 415 error for an old .doc or a file that is not Word. */
export async function wordToHtml(buffer: Buffer, name = ""): Promise<{ html: string }> {
  if (isDoc(buffer) || /\.doc$/i.test(name)) {
    throw new ResumePreviewError("This resume is an old Word file (.doc), which can’t be shown on the page. Use Download to open it.");
  }
  if (!isDocx(buffer)) throw new ResumePreviewError("This resume can’t be shown on the page. Use Download to open it.");
  try {
    const { value } = await mammoth.convertToHtml({ buffer });
    const html = cleanLinks(value || "").trim();
    return { html: html || "<p><em>This Word file has no text.</em></p>" };
  } catch (e) {
    throw new ResumePreviewError(`This Word file could not be read (${e instanceof Error ? e.message : String(e)}). Use Download to open it.`);
  }
}
