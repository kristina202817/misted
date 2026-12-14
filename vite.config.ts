import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig, type Plugin } from 'vite';

// Vercel sets this while building: the project's production domain, custom ones included.
const domain = process.env.VERCEL_PROJECT_PRODUCTION_URL;
const site = `https://${domain ?? 'misted.vercel.app'}`;

/** Link previews only work with absolute URLs. */
const siteUrl: Plugin = {
  name: 'site-url',
  transformIndexHtml: (html) => html.replaceAll('%SITE%', site),
};

// Phones only allow camera access over https, so the dev server uses a self-signed certificate.
// `npm run dev:local` is plain http for this computer only, where localhost is trusted as it is.
export default defineConfig(({ mode }) => {
  const plain = mode === 'plain';
  return {
    // On Vercel, notes always link to the public address, not to one deployment's own URL.
    define: { __SITE__: JSON.stringify(domain ? site : '') },
    plugins: [siteUrl, ...(plain ? [] : [basicSsl()])],
    server: plain
      ? { host: 'localhost', port: 5174, strictPort: true }
      : { host: true, port: 5173, strictPort: true },
    preview: { host: true },
  };
});
