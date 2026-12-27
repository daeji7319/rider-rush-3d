// Three.js ESM 로더 — CDN이 막히면 다음 CDN으로 자동 폴백한다.
const SOURCES = [
  'https://unpkg.com/three@0.170.0/build/three.module.js',
  'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js',
  'https://esm.sh/three@0.170.0',
];

let THREE = null;
let lastError = null;
for (const url of SOURCES) {
  try {
    const mod = await import(/* webpackIgnore: true */ url);
    if (mod && mod.WebGLRenderer && mod.Scene) {
      THREE = mod;
      break;
    }
  } catch (err) {
    lastError = err;
  }
}

if (!THREE) {
  throw new Error('THREE_CDN_FAILED ' + (lastError && lastError.message ? lastError.message : ''));
}

export default THREE;
