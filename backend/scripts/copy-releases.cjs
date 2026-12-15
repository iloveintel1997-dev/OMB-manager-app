// Copies backend/app-releases (signed APK + latest.json) into dist/, so in-app updates work even when
// the host deploys only the build output.
const { cpSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const src = join(__dirname, '..', 'app-releases');
const dest = join(__dirname, '..', 'dist', 'app-releases');
if (existsSync(src)) {
  cpSync(src, dest, { recursive: true });
  console.log('app-releases copied to dist');
} else console.log('no app-releases folder');
