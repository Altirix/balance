/*
 * The pdf.js worker (02 Architecture 13.6), bundled by Vite as a module worker of the app's own
 * origin: no CDN, no blob URL. It parses the PDF; the page only draws.
 */
import 'pdfjs-dist/build/pdf.worker.min.mjs';
