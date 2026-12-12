const { createApp } = require('./app');
const { createTokenVerifier } = require('./lib/supabase');

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

const verifyToken = createTokenVerifier({
  url: process.env.SUPABASE_URL,
  publicKey: process.env.SUPABASE_PUBLISHABLE_KEY,
});
const app = createApp({ verifyToken });

app.listen(port).on('listening', () => {
  console.log(`Server listening on port ${port}`);
});
