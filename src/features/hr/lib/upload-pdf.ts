import { EncryptedPDFError, PDFDocument } from 'pdf-lib';

// The transpiled pdf-lib error loses its subclass prototype.
const encryptedPdfMessage = new EncryptedPDFError().message;

export async function classifyHrUploadPdf(bytes: Uint8Array): Promise<'readable' | 'encrypted' | 'unreadable'> {
  try {
    const document = await PDFDocument.load(bytes, {
      throwOnInvalidObject: true,
      updateMetadata: false,
    });
    return document.getPageCount() > 0 ? 'readable' : 'unreadable';
  } catch (error) {
    return error instanceof Error && error.message === encryptedPdfMessage ? 'encrypted' : 'unreadable';
  }
}
