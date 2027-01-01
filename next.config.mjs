import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const configuredBuildCpus = Number.parseInt(process.env.COALA_NEXT_BUILD_CPUS ?? '', 10);
const nextBuildCpus = Number.isInteger(configuredBuildCpus) && configuredBuildCpus > 0
  ? configuredBuildCpus
  : 1;
const skipNextBuildTypecheck = process.env.COALA_NEXT_SKIP_TYPECHECK === 'true';
const useWebpackBuildWorker = process.env.COALA_NEXT_WEBPACK_BUILD_WORKER === 'true';
const documentPdfRuntimeAssets = [
  './src/features/hr/documents/assets/coala-shakes-letterhead-overlay-a4-v2.png',
  './node_modules/@fontsource/caladea/files/caladea-latin-400-normal.woff',
  './node_modules/@fontsource/caladea/files/caladea-latin-700-normal.woff',
];
// Logotipo e timbrado lidos do disco pelos PDFs do fechamento do ponto; sem isto a geração falha em produção.
const timeClosingPdfAssets = [
  './src/features/hr/documents/assets/coala-shakes-letterhead-overlay-a4-v2.png',
  './src/features/hr/documents/assets/coala-shakes-letterhead-mark-v1.png',
];
const systemDocumentTemplateAssets = [
  ...timeClosingPdfAssets,
  './docs/modelos-documentos/**/*.docx',
  './src/features/hr/documents/assets/coala-shakes-letterhead-a4-v2.png',
  ...documentPdfRuntimeAssets,
];
const pdfAnalysisRuntimeAssets = [
  './node_modules/pdfjs-dist/package.json',
  './node_modules/pdfjs-dist/legacy/build/pdf.mjs',
  './node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
  './node_modules/@napi-rs/canvas/*.{js,json}',
  './node_modules/@napi-rs/canvas-*/{package.json,*.node}',
];

const nextConfig = {
  // O E2E usa um diretório separado para não disputar o lock/cache com o
  // servidor de desenvolvimento que o time pode manter aberto na porta 3000.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  transpilePackages: ['@react-pdf/renderer'],
  // `npm run verify` executa o lint antes do build. Evita repetir a mesma
  // análise no Next e inundar o log do CI com a dívida legada em warnings.
  eslint: {
    ignoreDuringBuilds: true,
  },
  // O CI executa `next typegen` e `tsc --noEmit` antes do build. O App Hosting
  // pode omitir somente a segunda verificação feita internamente pelo Next.
  typescript: {
    ignoreBuildErrors: skipNextBuildTypecheck,
  },
  experimental: {
    // O padrão conservador continua em um worker. O App Hosting opta por dois
    // via variável BUILD, sem voltar a derivar uma quantidade irrestrita do host.
    cpus: nextBuildCpus,
    // Este projeto customiza o Webpack, então o Next não habilita o build worker
    // automaticamente. O worker isolado reduz a pressão de memória do build.
    webpackBuildWorker: useWebpackBuildWorker,
  },
  outputFileTracingIncludes: {
    '/api/mobile/payments/**': [
      ...pdfAnalysisRuntimeAssets,
      './node_modules/zxing-wasm/dist/reader/zxing_reader.wasm',
      './src/features/financial/payment-requests/boleto-printed-ocr.cjs',
      './node_modules/tesseract.js/src/**',
      './node_modules/tesseract.js-core/tesseract-core*.wasm',
      './node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
    ],
    '/api/financial/inbox/*/analyze': pdfAnalysisRuntimeAssets,
    '/api/financial/inbox/mobile-upload': pdfAnalysisRuntimeAssets,
    '/api/jobs/inter/reconcile': pdfAnalysisRuntimeAssets,
    '/api/webhooks/resend': pdfAnalysisRuntimeAssets,
    '/api/dp/payroll-cycles/statement': pdfAnalysisRuntimeAssets,
    '/api/dp/payroll-cycles/statement/analysis': pdfAnalysisRuntimeAssets,
    '/api/dp/payroll-cycles/receipts': pdfAnalysisRuntimeAssets,
    '/api/hr/onboarding/*/aso-workflow': [
      './public/coala-email-logo.jpg',
      './public/email/icons/file-text-pink.png',
      './public/email/icons/calendar-days-white.png',
      './public/email/icons/boxes/file-text-pink-14-in-28-fff0f6-r8.png',
      './public/email/icons/boxes/stethoscope-white-20-in-36-28b3d0-r11.png',
      './public/email/icons/boxes/building-2-pink-14-in-28-fff0f6-r9.png',
      './public/email/icons/boxes/user-round-pink-14-in-28-fff0f6-r9.png',
    ],
    '/api/hr/onboarding/*/aso-guide': [
      './src/features/hr/aso/assets/medclinc-logo.jpg',
      './src/features/hr/aso/assets/coala-shakes-letterhead-v1.png',
    ],
    '/api/hr/onboarding/*/accountant-form': [
      ...documentPdfRuntimeAssets,
    ],
    '/api/hr/onboarding/*/signature-documents': systemDocumentTemplateAssets,
    '/api/documents/generate': systemDocumentTemplateAssets,
    '/api/documents/generated/*': documentPdfRuntimeAssets,
    '/api/documents/templates/**': [...systemDocumentTemplateAssets, ...pdfAnalysisRuntimeAssets],
    '/api/dp/time-recording/mirrors/pdf': timeClosingPdfAssets,
    '/api/dp/time-recording/closing-packages': timeClosingPdfAssets,
    '/api/dp/time-recording/closing-packages/accountant': timeClosingPdfAssets,
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains; preload',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
          {
            key: 'Content-Security-Policy',
            value: "base-uri 'self'; object-src 'none'; frame-ancestors 'self'",
          },
        ],
      },
    ];
  },
  serverExternalPackages: [
    // PDF rasterization loads a platform-specific native binary through Node.
    // Webpack cannot parse the .node bindings as JavaScript modules.
    '@napi-rs/canvas',
    'zxing-wasm',
    'tesseract.js',
    // Server-side PDF routes use this isolated package alias so the renderer
    // resolves the application's React 18 runtime instead of Next's vendored
    // React reconciler. The browser renderer remains transpiled normally.
    'react-pdf-renderer-server',
    'react-pdf-react-server',
    '@google/genai',
    'handlebars',
    'express',
  ],
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'images.openfoodfacts.org' },
      { protocol: 'https', hostname: 'firebasestorage.googleapis.com' },
    ],
  },
  webpack: (config, { dev }) => {
    // Functions uses NodeNext .js imports; Next consumes the same TS sources.
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      '.js': ['.js', '.ts'],
    };
    if (dev) {
      config.cache = false;
    }

    config.resolve.alias['@/components/dp-context'] = path.resolve(__dirname, 'src/components/dp-context.tsx');
    return config;
  },
};
export default nextConfig;
