import chromium from '@sparticuz/chromium';

const isServerless = !!process.env.AWS_EXECUTION_ENV || !!process.env.VERCEL;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const puppeteer = isServerless ? require('puppeteer-core') : require('puppeteer');

/**
 * Print A4 pages of HTML (e.g. one report card each) into a single PDF, each page starting on a
 * new sheet. One browser for the lot, so a whole class prints in one go.
 */
export async function printPagesToPdf(pages: string[], title = 'Report Card'): Promise<Buffer> {
  const body = pages
    .map((html, i) => `<div class="sheet"${i < pages.length - 1 ? ' style="page-break-after: always; break-after: page;"' : ''}>${html}</div>`)
    .join('\n');
  const fullHtml = `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8">
    <title>${title.replace(/[<>&]/g, '')}</title>
    <style>
      body { margin: 0; padding: 0; font-family: Arial, sans-serif; }
      @page { size: A4; margin: 0; }
    </style>
  </head>
  <body>
    ${body}
  </body>
</html>`;

  const browser = await puppeteer.launch(
    isServerless
      ? { args: chromium.args, defaultViewport: { width: 1280, height: 800 }, executablePath: await chromium.executablePath(), headless: true }
      : { defaultViewport: { width: 1280, height: 800 }, headless: true },
  );
  try {
    const page = await browser.newPage();
    await page.setContent(fullHtml, { waitUntil: 'networkidle0' });
    const pdf = await page.pdf({ printBackground: true, preferCSSPageSize: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } });
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
}
