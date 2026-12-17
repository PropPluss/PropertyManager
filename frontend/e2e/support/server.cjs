const path = require('node:path');

(async () => {
  const { createServer } = await import('vite');
  const { default: react } = await import('@vitejs/plugin-react');
  const server = await createServer({
    root: path.resolve(__dirname, '../..'),
    configFile: false,
    envDir: false,
    cacheDir: 'node_modules/.vite-e2e',
    plugins: [react()],
    // Never read .env/.env.local or route this suite to the developer's APIs.
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://auth-fixture.invalid'),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify('sb_publishable_fixture'),
      'import.meta.env.VITE_ARCGIS_API_KEY': JSON.stringify(''),
    },
    server: { host: '127.0.0.1', port: 5186, strictPort: true },
  });
  await server.listen();
  console.log('Isolated T23 frontend listening on 127.0.0.1:5186');
})().catch(error => { console.error(error); process.exitCode = 1; });
