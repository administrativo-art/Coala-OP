import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';

export class AccountantPackageFileError extends Error {
  /** Texto próprio, sem nada da biblioteca de origem: pode ir para a tela. */
  readonly safeMessage: string;

  constructor(readonly label: string) {
    const safeMessage = `Não foi possível incluir "${label}" no PDF. Abra o arquivo separado.`;
    super(safeMessage);
    this.name = 'AccountantPackageFileError';
    this.safeMessage = safeMessage;
  }
}

const A4 = { width: 595.28, height: 841.89 };
const MARGIN = 24;

/**
 * Junta o pacote num PDF só, para conferência. Nada é gravado. Um arquivo que não entra
 * interrompe a montagem: um pacote incompleto pareceria completo.
 */
export async function buildAccountantPackagePdf(files: { label: string; bytes: Uint8Array; mimeType: string }[]) {
  const output = await PDFDocument.create();
  for (const file of files) {
    try {
      const isPdf = Buffer.from(file.bytes.subarray(0, 5)).toString('latin1') === '%PDF-';
      if (isPdf) {
        const source = await PDFDocument.load(file.bytes);
        const pages = await output.copyPages(source, source.getPageIndices());
        pages.forEach(page => output.addPage(page));
        continue;
      }
      // Fotos: corrige a rotação do celular e reduz o que for maior que o necessário para leitura.
      const jpeg = await sharp(file.bytes)
        .rotate()
        .flatten({ background: '#ffffff' })
        .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 85 })
        .toBuffer();
      const image = await output.embedJpg(jpeg);
      const page = output.addPage([A4.width, A4.height]);
      const scale = Math.min((A4.width - MARGIN * 2) / image.width, (A4.height - MARGIN * 2) / image.height, 1);
      const width = image.width * scale;
      const height = image.height * scale;
      page.drawImage(image, { x: (A4.width - width) / 2, y: (A4.height - height) / 2, width, height });
    } catch {
      throw new AccountantPackageFileError(file.label);
    }
  }
  return output.save();
}
