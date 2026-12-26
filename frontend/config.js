/*
 * Set this to the public URL of the deployed FastAPI service before deploying
 * the frontend to Vercel. Leave it empty for local development.
 */
const isLocal =
  window.location.protocol === 'file:' ||
  ['localhost', '127.0.0.1'].includes(window.location.hostname);

window.CHURNIQ_API_URL = isLocal
  ? ''
  : 'https://ecommerce-churnprediction-1.onrender.com';
