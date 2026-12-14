import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vite';

// Phones only allow camera access over https, so the dev server uses a self-signed certificate.
// `npm run dev:local` is plain http for this computer only, where localhost is trusted as it is.
export default defineConfig(({ mode }) =>
  mode === 'plain'
    ? { server: { host: 'localhost', port: 5174, strictPort: true } }
    : {
        plugins: [basicSsl()],
        server: { host: true, port: 5173, strictPort: true },
        preview: { host: true },
      },
);
