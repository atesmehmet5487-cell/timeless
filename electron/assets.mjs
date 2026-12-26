/** Derlemeden sonra gereken dosyalar: modül türü ve saat yanı simgesi. */
import { copyFileSync } from 'node:fs';
import sharp from 'sharp';

copyFileSync('electron/dist-package.json', 'dist-electron/package.json');
await sharp('build/icon.png').resize(32, 32).png().toFile('dist-electron/tray.png');
